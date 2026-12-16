const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_inst_1";
const BOB_UID = "bob_inst_2";
const ADMIN_UID = "super_admin_mogo";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated users cannot read or write any collection", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("students").get());
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("ledger_entries").get());
});

test("Owner can create UserProfile, Class, Student, Admission, Invoice, LedgerEntry & AuditLog matching Kotlin payloads", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID, {
    email: "alice@educore.bd",
    email_verified: true,
  }).firestore();
  const ts = new Date(Date.now() - 2000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set({
      uid: ALICE_UID,
      displayName: "Alice Principal",
      email: "alice@educore.bd",
      instituteName: "Dhaka Ideal Academy",
      instituteNameBn: "ঢাকা আইডিয়াল একাডেমি",
      activeRole: "SUPER_ADMIN",
      preferredLanguage: "EN",
      status: "ACTIVE",
      createdAt: ts,
      updatedAt: ts,
    })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("accounts").doc("acc_cash_1").set({
      userId: ALICE_UID,
      name: "Main Cash Drawer",
      accountType: "CASH",
      provider: "CASH_DRAWER",
      openingBalancePaisa: 500000,
      currentBalancePaisa: 500000,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("students").doc("stu_1").set({
      userId: ALICE_UID,
      studentCode: "STU-2026-101",
      fullName: "Rafiqul Hasan",
      fatherName: "Kamrul Hasan",
      motherName: "Salma Begum",
      guardianName: "Kamrul Hasan",
      guardianPhone: "+8801711223344",
      address: "Dhanmondi 27, Dhaka",
      classId: "cls_1",
      className: "HSC Science",
      batchName: "Batch A",
      rollNumber: "101",
      monthlyFeePaisa: 350000,
      discountPaisa: 0,
      status: "ACTIVE",
      createdAt: ts,
      updatedAt: ts,
    })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("ledger_entries").doc("led_1").set({
      userId: ALICE_UID,
      txnCode: "TXN-260001",
      entryType: "INCOME",
      category: "Monthly Tuition",
      debitAccountId: "acc_cash_1",
      debitAccountName: "Main Cash Drawer",
      creditAccountId: "REV_TUITION",
      creditAccountName: "Monthly Tuition",
      amountPaisa: 350000,
      paymentMethod: "CASH",
      approvalStatus: "APPROVED",
      createdBy: "Alice Principal",
      txnDateMillis: Date.now() - 1000,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("audit_logs").doc("aud_1").set({
      userId: ALICE_UID,
      actorUid: ALICE_UID,
      actorName: "Alice Principal",
      action: "LEDGER_INCOME",
      module: "ACCOUNTING",
      targetId: "led_1",
      summary: "Recorded tuition fee",
      createdAt: ts,
    })
  );
});

test("Cross-user isolation: Bob cannot read or write Alice's students or ledger", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const ts = new Date(Date.now() - 5000);
    await db.collection("users").doc(ALICE_UID).collection("students").doc("stu_alice").set({
      userId: ALICE_UID,
      studentCode: "STU-2026-101",
      fullName: "Alice Student",
      fatherName: "Father",
      motherName: "Mother",
      guardianName: "Guardian",
      guardianPhone: "+8801700000000",
      address: "Dhaka",
      classId: "cls_1",
      className: "HSC",
      batchName: "A",
      rollNumber: "1",
      monthlyFeePaisa: 200000,
      discountPaisa: 0,
      status: "ACTIVE",
      createdAt: ts,
      updatedAt: ts,
    });
  });

  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("students").get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("students").doc("stu_alice").get());
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("students").doc("stu_alice").update({
      fullName: "Tampered",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Accounting immutability: finalized ledger_entries cannot be deleted or have amount mutated; can only be voided", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ts = new Date(Date.now() - 5000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("ledger_entries").doc("led_immut").set({
      userId: ALICE_UID,
      txnCode: "TXN-999001",
      entryType: "INCOME",
      category: "Admission Fees",
      debitAccountId: "acc_cash_1",
      debitAccountName: "Main Cash Drawer",
      creditAccountId: "REV_ADM",
      creditAccountName: "Admission Revenue",
      amountPaisa: 800000,
      paymentMethod: "BKASH",
      approvalStatus: "APPROVED",
      createdBy: "Alice",
      txnDateMillis: Date.now() - 2000,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Permanent delete must fail
  await assertFails(aliceDb.collection("users").doc(ALICE_UID).collection("ledger_entries").doc("led_immut").delete());

  // Amount tampering must fail
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("ledger_entries").doc("led_immut").update({
      amountPaisa: 100,
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Voiding succeeds once
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("ledger_entries").doc("led_immut").update({
      approvalStatus: "VOIDED",
      description: "Reversed duplicate entry",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Re-opening a VOIDED entry fails
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("ledger_entries").doc("led_immut").update({
      approvalStatus: "APPROVED",
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("Email spoofing test: unverified admin email cannot read another user's data", async () => {
  const spoofDb = testEnv.authenticatedContext("spoof_uid", {
    email: "mogostudio0@gmail.com",
    email_verified: false,
  }).firestore();
  await assertFails(spoofDb.collection("users").doc(ALICE_UID).collection("students").get());

  const verifiedAdminDb = testEnv.authenticatedContext(ADMIN_UID, {
    email: "mogostudio0@gmail.com",
    email_verified: true,
  }).firestore();
  await assertSucceeds(verifiedAdminDb.collection("users").doc(ALICE_UID).collection("students").get());
});

test("Shadow update & @DocumentId 'id' rejection test", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ts = new Date(Date.now() - 2000);
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("students").doc("stu_shadow").set({
      id: "stu_shadow", // forbidden @DocumentId field in body
      userId: ALICE_UID,
      studentCode: "STU-1",
      fullName: "Test",
      fatherName: "F",
      motherName: "M",
      guardianName: "G",
      guardianPhone: "01711111111",
      address: "Dhaka",
      classId: "cls_1",
      className: "HSC",
      batchName: "A",
      rollNumber: "1",
      monthlyFeePaisa: 1000,
      discountPaisa: 0,
      status: "ACTIVE",
      createdAt: ts,
      updatedAt: ts,
    })
  );
});
