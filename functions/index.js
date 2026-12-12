"use strict";

const crypto = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError, onCall, onRequest } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");
const Razorpay = require("razorpay");

initializeApp();
setGlobalOptions({ region: "asia-south1", maxInstances: 10 });

const db = getFirestore();
const razorpayKeyId = defineSecret("RAZORPAY_KEY_ID");
const razorpayKeySecret = defineSecret("RAZORPAY_KEY_SECRET");
const razorpayWebhookSecret = defineSecret("RAZORPAY_WEBHOOK_SECRET");
const TOP_UP_AMOUNTS_PAISE = new Set([10_000, 50_000, 100_000, 500_000, 1_000_000]);
const MAX_TEAM_CAPACITY = 100;

function requireUid(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in to continue.");
  }
  return request.auth.uid;
}

function razorpayClient() {
  return new Razorpay({
    key_id: razorpayKeyId.value(),
    key_secret: razorpayKeySecret.value()
  });
}

function safeEqualHex(left, right) {
  if (typeof left !== "string" || typeof right !== "string" ||
      !/^[a-f0-9]+$/i.test(left) || !/^[a-f0-9]+$/i.test(right)) {
    return false;
  }
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function walletRef(uid) {
  return db.doc(`users/${uid}/wallet/summary`);
}

function paymentRef(id) {
  return db.doc(`walletPayments/${id}`);
}

function razorpaySignature(orderId, paymentId) {
  return crypto.createHmac("sha256", razorpayKeySecret.value())
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

async function creditWallet(paymentId, providerPayment) {
  const paymentDocument = paymentRef(paymentId);
  const paymentSnapshot = await paymentDocument.get();
  if (!paymentSnapshot.exists) {
    throw new Error("Wallet payment record was not found.");
  }
  const payment = paymentSnapshot.data();
  if (providerPayment.order_id !== payment.orderId ||
      providerPayment.amount !== payment.amountPaise ||
      providerPayment.currency !== "INR" ||
      providerPayment.status !== "captured") {
    throw new Error("Captured payment details do not match the wallet order.");
  }

  const summaryDocument = walletRef(payment.uid);
  const transactionDocument = db.doc(`users/${payment.uid}/walletTransactions/${paymentId}`);
  await db.runTransaction(async transaction => {
    const [currentPayment, currentSummary] = await Promise.all([
      transaction.get(paymentDocument),
      transaction.get(summaryDocument)
    ]);
    if (!currentPayment.exists) {
      throw new Error("Wallet payment record was not found.");
    }
    if (currentPayment.data().status === "credited") return;
    if (currentPayment.data().status !== "pending" ||
        currentPayment.data().orderId !== providerPayment.order_id) {
      throw new Error("Wallet payment is not pending.");
    }

    const currentBalance = currentSummary.exists ? currentSummary.data().balancePaise : 0;
    if (!Number.isSafeInteger(currentBalance) || currentBalance < 0) {
      throw new Error("Wallet balance is invalid.");
    }
    transaction.set(summaryDocument, {
      balancePaise: currentBalance + payment.amountPaise,
      currency: "INR",
      updatedAt: FieldValue.serverTimestamp()
    });
    transaction.set(transactionDocument, {
      type: "topup",
      status: "completed",
      amountPaise: payment.amountPaise,
      currency: "INR",
      createdAt: FieldValue.serverTimestamp(),
      provider: "razorpay",
      providerPaymentId: providerPayment.id
    });
    transaction.update(paymentDocument, {
      status: "credited",
      providerPaymentId: providerPayment.id,
      creditedAt: FieldValue.serverTimestamp()
    });
  });
}

exports.createWalletTopUp = onCall({
  secrets: [razorpayKeyId, razorpayKeySecret],
  enforceAppCheck: true
}, async request => {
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
      throw new HttpsError("resource-exhausted", "Wait a few seconds before starting another top-up.");
    }
    transaction.set(rateLimitDocument, { lastCreatedAt: Timestamp.now() });
  });

  const id = crypto.randomUUID();
  const record = paymentRef(id);
  await record.create({
    uid,
    amountPaise,
    currency: "INR",
    status: "creating",
    createdAt: FieldValue.serverTimestamp()
  });

  try {
    const order = await razorpayClient().orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt: id,
      notes: { uid, walletPaymentId: id }
    });
    await record.update({
      orderId: order.id,
      status: "pending",
      updatedAt: FieldValue.serverTimestamp()
    });
    return { paymentId: id, orderId: order.id, amountPaise, currency: "INR", keyId: razorpayKeyId.value() };
  } catch (error) {
    await record.update({ status: "failed", updatedAt: FieldValue.serverTimestamp() });
    console.error("Razorpay order creation failed:", error);
    throw new HttpsError("unavailable", "Could not start the payment. Please try again.");
  }
});

exports.verifyWalletTopUp = onCall({
  secrets: [razorpayKeySecret],
  enforceAppCheck: true
}, async request => {
  const uid = requireUid(request);
  const { paymentId, orderId, providerPaymentId, signature } = request.data || {};
  if (![paymentId, orderId, providerPaymentId, signature].every(value =>
    typeof value === "string" && value.length > 0 && value.length <= 200)) {
    throw new HttpsError("invalid-argument", "Payment verification data is incomplete.");
  }

  const record = await paymentRef(paymentId).get();
  if (!record.exists || record.data().uid !== uid || record.data().orderId !== orderId) {
    throw new HttpsError("permission-denied", "This payment does not belong to your account.");
  }
  if (!safeEqualHex(razorpaySignature(orderId, providerPaymentId), signature)) {
    throw new HttpsError("permission-denied", "Payment signature is invalid.");
  }

  try {
    const payment = await razorpayClient().payments.fetch(providerPaymentId);
    if (payment.order_id !== orderId || payment.status !== "captured") {
      throw new HttpsError("failed-precondition", "Payment has not been captured.");
    }
    await creditWallet(paymentId, payment);
    const summary = await walletRef(uid).get();
    return { balancePaise: summary.exists ? summary.data().balancePaise : 0 };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("Wallet top-up verification failed:", error);
    throw new HttpsError("unavailable", "Could not verify the payment. Contact support if money was deducted.");
  }
});

exports.razorpayWebhook = onRequest({
  secrets: [razorpayKeySecret, razorpayWebhookSecret],
  timeoutSeconds: 60
}, async (request, response) => {
  if (request.method !== "POST") {
    response.status(405).send("Method not allowed");
    return;
  }
  const signature = request.get("x-razorpay-signature");
  const expected = crypto.createHmac("sha256", razorpayWebhookSecret.value())
    .update(request.rawBody)
    .digest("hex");
  if (!safeEqualHex(expected, signature)) {
    response.status(401).send("Invalid webhook signature");
    return;
  }

  const event = request.body?.event;
  const entity = request.body?.payload?.payment?.entity;
  if (event === "payment.captured" && typeof entity?.order_id === "string") {
    try {
      const payments = await db.collection("walletPayments")
        .where("orderId", "==", entity.order_id)
        .limit(1)
        .get();
      if (!payments.empty) {
        await creditWallet(payments.docs[0].id, entity);
      }
    } catch (error) {
      console.error("Razorpay webhook could not credit wallet:", error);
      response.status(500).send("Wallet credit failed");
      return;
    }
  }
  response.status(200).send("ok");
});

exports.joinMatch = onCall({
  enforceAppCheck: true
}, async request => {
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
        filledTeams: (match.filledTeams || 0) + 1,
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
