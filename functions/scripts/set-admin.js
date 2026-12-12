"use strict";

const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

const uid = process.argv[2];
if (!uid) {
  console.error("Usage: npm run set-admin -- <firebase-auth-uid>");
  process.exitCode = 1;
} else {
  initializeApp({ credential: applicationDefault() });
  getAuth().getUser(uid)
    .then(user => getAuth().setCustomUserClaims(uid, { ...user.customClaims, admin: true }))
    .then(() => console.log(`Granted admin claim to ${uid}`))
    .catch(error => {
      console.error("Could not grant admin claim:", error.message);
      process.exitCode = 1;
    });
}
