"use strict";

const crypto = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");

initializeApp();
setGlobalOptions({ region: "asia-south1", maxInstances: 10 });

const db = getFirestore();
const TOP_UP_AMOUNTS_PAISE = new Set([10_000, 50_000, 100_000, 500_000, 1_000_000]);
const MAX_TEAM_CAPACITY = 100;
const REQUEST_ID_PATTERN = /^[a-f0-9-]{36}$/i;

function requireUid(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in to continue.");
  }
  return request.auth.uid;
}

function requireAdmin(request) {
  if (!request.auth || request.auth.token.admin !== true) {
    throw new HttpsError("permission-denied", "Admin access is required.");
  }
  return request.auth.uid;
}

function walletRef(uid) {
  return db.doc(`users/${uid}/wallet/summary`);
}

function topUpRequestRef(uid, requestId) {
  return db.doc(`users/${uid}/topUpRequests/${requestId}`);
}

function referenceKey(value) {
  return crypto.createHash("sha256").update(value.toUpperCase()).digest("hex");
}

exports.createTopUpRequest = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireUid(request);
  const amountPaise = Number(request.data?.amountPaise);
  if (!Number.isSafeInteger(amountPaise) || !TOP_UP_AMOUNTS_PAISE.has(amountPaise)) {
    throw new HttpsError("invalid-argument", "Choose one of the listed top-up amounts.");
  }

  const rateLimitDocument = db.doc(`walletTopUpLimits/${uid}`);
  await db.runTransaction(async transaction => {
    const previous = await transaction.get(rateLimitDocument);
    const lastCreatedAt = previous.exists ? previous.data().lastCreatedAt?.toMillis?.() || 0 : 0;
    if (Date.now() - lastCreatedAt < 10_000) {
      throw new HttpsError("resource-exhausted", "Wait a few seconds before starting another request.");
    }
    transaction.set(rateLimitDocument, { lastCreatedAt: Timestamp.now() });
  });

  const requestId = crypto.randomUUID();
  await topUpRequestRef(uid, requestId).create({
    uid,
    amountPaise,
    currency: "INR",
    status: "awaiting_payment",
    createdAt: FieldValue.serverTimestamp()
  });
  return { requestId, amountPaise, currency: "INR" };
});

exports.submitTopUpReference = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireUid(request);
  const { requestId, upiReference } = request.data || {};
  if (typeof requestId !== "string" || !REQUEST_ID_PATTERN.test(requestId) ||
      typeof upiReference !== "string" || !/^[a-z0-9-]{6,50}$/i.test(upiReference.trim())) {
    throw new HttpsError("invalid-argument", "Enter a valid UPI transaction reference.");
  }
  const normalizedReference = upiReference.trim().toUpperCase();
  const referenceId = referenceKey(normalizedReference);
  const requestDocument = topUpRequestRef(uid, requestId);
  const referenceDocument = db.doc(`upiReferences/${referenceId}`);

  try {
    await db.runTransaction(async transaction => {
      const [topUpRequest, existingReference] = await Promise.all([
        transaction.get(requestDocument),
        transaction.get(referenceDocument)
      ]);
      if (!topUpRequest.exists || topUpRequest.data().uid !== uid) {
        throw new HttpsError("not-found", "Top-up request not found.");
      }
      if (topUpRequest.data().status !== "awaiting_payment") {
        throw new HttpsError("failed-precondition", "This request has already been submitted.");
      }
      if (existingReference.exists) {
        throw new HttpsError("already-exists", "That UPI reference has already been submitted.");
      }
      transaction.create(referenceDocument, {
        uid,
        requestId,
        status: "pending_review",
        createdAt: FieldValue.serverTimestamp()
      });
      transaction.update(requestDocument, {
        status: "pending_review",
        upiReference: normalizedReference,
        referenceKey: referenceId,
        submittedAt: FieldValue.serverTimestamp()
      });
    });
    return { status: "pending_review" };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("Could not submit UPI reference:", error);
    throw new HttpsError("internal", "Could not submit the payment reference.");
  }
});

exports.listPendingTopUps = onCall({ enforceAppCheck: true }, async request => {
  requireAdmin(request);
  const pending = await db.collectionGroup("topUpRequests")
    .where("status", "==", "pending_review")
    .limit(50)
    .get();
  return {
    requests: pending.docs.map(snapshot => {
      const data = snapshot.data();
      return {
        uid: data.uid,
        requestId: snapshot.id,
        amountPaise: data.amountPaise,
        upiReference: data.upiReference,
        submittedAt: data.submittedAt?.toMillis?.() || 0
      };
    })
  };
});

exports.reviewTopUp = onCall({ enforceAppCheck: true }, async request => {
  const reviewerUid = requireAdmin(request);
  const { uid, requestId, decision } = request.data || {};
  if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uid) ||
      typeof requestId !== "string" || !REQUEST_ID_PATTERN.test(requestId) ||
      !["approve", "reject"].includes(decision)) {
    throw new HttpsError("invalid-argument", "Top-up review details are invalid.");
  }

  const requestDocument = topUpRequestRef(uid, requestId);
  const summaryDocument = walletRef(uid);
  const ledgerDocument = db.doc(`users/${uid}/walletTransactions/topup_${requestId}`);
  try {
    let updatedBalance = 0;
    await db.runTransaction(async transaction => {
      const currentRequest = await transaction.get(requestDocument);
      if (!currentRequest.exists || currentRequest.data().status !== "pending_review") {
        throw new HttpsError("failed-precondition", "Top-up request is no longer awaiting review.");
      }
      const topUp = currentRequest.data();
      const summary = await transaction.get(summaryDocument);
      const currentBalance = summary.exists ? summary.data().balancePaise : 0;
      if (!Number.isSafeInteger(currentBalance) || currentBalance < 0 ||
          !Number.isSafeInteger(topUp.amountPaise) || !TOP_UP_AMOUNTS_PAISE.has(topUp.amountPaise)) {
        throw new HttpsError("failed-precondition", "Wallet or top-up amount is invalid.");
      }
      updatedBalance = currentBalance;
      if (decision === "approve") {
        const existingLedger = await transaction.get(ledgerDocument);
        if (existingLedger.exists) {
          throw new HttpsError("already-exists", "This top-up has already been credited.");
        }
        updatedBalance += topUp.amountPaise;
        transaction.set(summaryDocument, {
          balancePaise: updatedBalance,
          currency: "INR",
          updatedAt: FieldValue.serverTimestamp()
        });
        transaction.create(ledgerDocument, {
          type: "topup",
          status: "completed",
          amountPaise: topUp.amountPaise,
          currency: "INR",
          provider: "manual_upi",
          upiReference: topUp.upiReference,
          createdAt: FieldValue.serverTimestamp()
        });
      }
      transaction.update(requestDocument, {
        status: decision === "approve" ? "approved" : "rejected",
        reviewedAt: FieldValue.serverTimestamp(),
        reviewedBy: reviewerUid
      });
      if (topUp.referenceKey) {
        transaction.update(db.doc(`upiReferences/${topUp.referenceKey}`), {
          status: decision === "approve" ? "approved" : "rejected",
          reviewedAt: FieldValue.serverTimestamp()
        });
      }
    });
    return { status: decision === "approve" ? "approved" : "rejected", balancePaise: updatedBalance };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("Could not review top-up:", error);
    throw new HttpsError("internal", "Could not review the top-up request.");
  }
});

exports.joinMatch = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireUid(request);
  const { matchId, team, players } = request.data || {};
  if (typeof matchId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(matchId) ||
      !Number.isSafeInteger(team) || team < 1 ||
      !Array.isArray(players) || players.length < 1 || players.length > 4 ||
      players.some(name => typeof name !== "string" || !name.trim() || name.trim().length > 24)) {
    throw new HttpsError("invalid-argument", "Match and player details are invalid.");
  }
  const playerNames = players.map(name => name.trim());
  const matchDocument = db.doc(`matches/${matchId}`);
  const teamDocument = db.doc(`matches/${matchId}/teams/${team}`);
  const registrationDocument = db.doc(`users/${uid}/registrations/${matchId}`);
  const summaryDocument = walletRef(uid);
  const ledgerDocument = db.doc(`users/${uid}/walletTransactions/entry_${matchId}`);

  try {
    let updatedBalance = 0;
    await db.runTransaction(async transaction => {
      const [matchSnapshot, teamSnapshot, registrationSnapshot, summarySnapshot] = await Promise.all([
        transaction.get(matchDocument),
        transaction.get(teamDocument),
        transaction.get(registrationDocument),
        transaction.get(summaryDocument)
      ]);
      if (!matchSnapshot.exists) throw new HttpsError("not-found", "Match not found.");
      const match = matchSnapshot.data();
      const startAt = match.startAt instanceof Timestamp ? match.startAt.toMillis() : 0;
      if (match.status !== "upcoming" || startAt <= Date.now()) {
        throw new HttpsError("failed-precondition", "This match is no longer accepting entries.");
      }
      if (![1, 2, 4].includes(match.teamSize) || players.length !== match.teamSize ||
          !Number.isSafeInteger(match.capacity) || match.capacity < 1 ||
          match.capacity > MAX_TEAM_CAPACITY || team > match.capacity ||
          !Number.isSafeInteger(match.entryFeePaise) || match.entryFeePaise < 0 ||
          !Number.isSafeInteger(match.filledTeams) || match.filledTeams < 0 ||
          match.filledTeams >= match.capacity) {
        throw new HttpsError("failed-precondition", "Match configuration is invalid.");
      }
      if (registrationSnapshot.exists) {
        throw new HttpsError("already-exists", "You already joined this match.");
      }
      if (teamSnapshot.exists && teamSnapshot.data().status !== "open") {
        throw new HttpsError("already-exists", "That team is no longer available.");
      }

      const totalPaise = match.entryFeePaise * match.teamSize;
      const balancePaise = summarySnapshot.exists ? summarySnapshot.data().balancePaise : 0;
      if (!Number.isSafeInteger(balancePaise) || balancePaise < 0) {
        throw new HttpsError("failed-precondition", "Wallet balance is invalid.");
      }
      if (balancePaise < totalPaise) {
        throw new HttpsError("failed-precondition", "Your wallet balance is too low.");
      }
      updatedBalance = balancePaise - totalPaise;
      transaction.set(summaryDocument, {
        balancePaise: updatedBalance,
        currency: "INR",
        updatedAt: FieldValue.serverTimestamp()
      });
      transaction.set(teamDocument, {
        teamNumber: team,
        status: "confirmed",
        updatedAt: FieldValue.serverTimestamp()
      });
      transaction.create(registrationDocument, {
        matchId,
        title: match.title,
        team,
        players: playerNames,
        amountPaise: totalPaise,
        currency: "INR",
        joinedAt: FieldValue.serverTimestamp()
      });
      transaction.set(matchDocument, {
        filledTeams: match.filledTeams + 1,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      transaction.create(ledgerDocument, {
        type: "entry",
        status: "completed",
        amountPaise: -totalPaise,
        currency: "INR",
        matchId,
        createdAt: FieldValue.serverTimestamp()
      });
    });
    return { balancePaise: updatedBalance };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("Match registration failed:", error);
    throw new HttpsError("internal", "Could not complete the registration.");
  }
});

exports.createMatch = onCall({ enforceAppCheck: true }, async request => {
  if (!request.auth || request.auth.token.admin !== true) {
    throw new HttpsError("permission-denied", "Admin access is required.");
  }
  const { title, modeId, teamSize, capacity, feeRupees, startAt } = request.data || {};
  if (typeof title !== "string" || !title.trim() || title.trim().length > 80 ||
      typeof modeId !== "string" || !/^[A-Z0-9_-]{1,40}$/.test(modeId) ||
      ![1, 2, 4].includes(teamSize) || !Number.isSafeInteger(capacity) ||
      capacity < 2 || capacity > MAX_TEAM_CAPACITY ||
      !Number.isSafeInteger(feeRupees) || feeRupees < 0 || feeRupees > 10_000 ||
      typeof startAt !== "string" || !Number.isFinite(Date.parse(startAt)) ||
      Date.parse(startAt) <= Date.now()) {
    throw new HttpsError("invalid-argument", "Match details are invalid.");
  }
  const reference = db.collection("matches").doc();
  await reference.create({
    title: title.trim(),
    modeId,
    teamSize,
    capacity,
    entryFeePaise: feeRupees * 100,
    prizePaise: 0,
    perKillPaise: 0,
    status: "upcoming",
    filledTeams: 0,
    startAt: Timestamp.fromDate(new Date(startAt)),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });
  return { matchId: reference.id };
});
