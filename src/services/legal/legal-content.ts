/**
 * Privacy Policy / Terms & Conditions shown on the customer's phone during enrollment (see
 * TermsAcceptanceActivity in nexlock-agent), before the enrollment handshake completes.
 *
 * DRAFT CONTENT, redrafted against RBI's Digital Lending Guidelines (Sept 2022 circular) and
 * related fair-practice/recovery norms — still not reviewed by a lawyer, and still must get real
 * legal review before this governs an actual financing agreement. Two gaps below are NOT fixable
 * by wording alone and are left as explicit bracketed placeholders rather than invented facts:
 *
 * 1. REGULATED ENTITY: RBI requires every digital lending arrangement to name the bank/NBFC
 *    actually extending credit — a dealer/LSP that isn't itself RBI-regulated can only ever act
 *    on one's behalf. If there's no licensed NBFC/bank partner behind these EMI loans, that's a
 *    licensing question to resolve with counsel, not a text edit.
 * 2. KEY FACT STATEMENT: RBI mandates a standardized pre-loan disclosure of APR, all fees, and
 *    total cost of credit. That needs real per-loan figures and belongs in the loan/EMI flow
 *    itself, not as invented numbers in this static document.
 *
 * Every other bracketed [placeholder] below (Grievance Officer name/contact, foreclosure terms)
 * needs a real answer filled in before this goes live. The day counts used (3-day lock notice,
 * 24-hour unlock/wrongful-lock SLA, 7-day escalation window, 90-day post-closure retention) are
 * reasonable proposed defaults aligned with common NBFC recovery/fair-practice norms — confirm
 * or adjust them to match actual policy, they are not RBI-mandated exact numbers.
 */

const LAST_UPDATED = "September 2026";

export const privacyPolicy = {
  title: "Privacy Policy",
  lastUpdated: LAST_UPDATED,
  content: `This Privacy Policy explains how NexLock ("we", "us") and your financing dealer collect and use information from the device financed through your dealer and enrolled in the NexLock Device Protection Program.

This program is designed to collect only the information needed to manage your loan and recover the device in case of non-payment. We do not access your contacts, photos, gallery, camera, microphone, call recordings, or messages, and this app does not request or hold permission to do so.

1. Information We Collect, and Why Each Is Needed
None of the following is optional if you wish to use a financed device through this program, because the service depends on it — but nothing beyond this list is ever collected.
- Device identifiers (IMEI, serial number, Android device ID, model, manufacturer): to identify and manage your specific enrolled device.
- Location (approximate or precise): collected only to help locate the device if your EMI payment is significantly overdue and your dealer is unable to reach you through normal means.
- SIM and network information (SIM presence, carrier name, and phone number where available): to help your dealer and NexLock support contact you about your loan.
- Device status (battery level, connectivity, storage, app version): to confirm the device is online and the protection app is functioning normally.

2. How We Use This Information
- To enable your dealer to lock or unlock this device based on your EMI payment status.
- To help locate the device if payments are significantly overdue and you cannot be reached.
- To provide customer support and resolve disputes about lock/unlock actions.
- To send you payment reminders on this device.
We do not use this information for advertising, profiling, or any purpose unrelated to this loan.

3. Who Can Access This Information
- Your financing dealer, solely to manage your loan and this device.
- NexLock, as the technology platform operating this service on your dealer's behalf.
- [Name of the regulated bank/NBFC extending this credit, if your dealer is not itself the lender].
We do not sell this information to any third party, and we do not share it for marketing purposes.

4. How Long We Keep This Information
We retain this information for the duration of your active EMI loan, and for 90 days after your loan is fully closed or the device is released, to handle any post-closure disputes. After that period we delete or irreversibly anonymize it, except where a longer period is required by law (for example, tax or audit record-keeping).

5. Your Rights
You have the right to:
- Ask what information we hold about your device and loan.
- Ask us to correct inaccurate information.
- Request deletion of your information once your loan is closed and any legally required retention period has passed.
- Raise a complaint about how your information is handled (see Grievance Redressal in our Terms & Conditions).
To exercise any of these rights, contact NexLock support at support@nexusdig.in or 7710070322.

6. Changes to This Policy
If we make a material change to this policy, we will notify you through the app before it takes effect. Continuing to use this device after that notice constitutes acceptance of the revised policy.`,
};

export const termsAndConditions = {
  title: "Terms & Conditions",
  lastUpdated: LAST_UPDATED,
  content: `By tapping "I Agree," you confirm that you understand and accept the following terms, which apply for as long as this device remains financed under an active EMI loan through your dealer. Please also read our Privacy Policy, which explains what device information is collected and why.

1. This Is a Condition of Financing, Not a General App Permission
This device has been enrolled in the NexLock Device Protection Program as a condition of the EMI financing extended for this device[, by [Regulated Entity Name] through your dealer]. The NexLock Agent app is installed with Device Owner privileges on this device, which allow your dealer, through NexLock, to remotely lock or unlock it, strictly for the purposes described below.

2. What This App Does NOT Do
The NexLock Agent does not access your contacts, photos, gallery, camera, microphone, call recordings, or messages, and cannot read the content of your calls or texts. Its access is limited to the device and location information described in our Privacy Policy.

3. Payment-Linked Locking
If your EMI payment is overdue, your dealer may lock this device remotely, but only after at least 3 days' notice has been given for that due date, through an SMS, an app notification, or a call to the phone number on file. When locked, the device will display the reason for the lock and your dealer's contact details.

4. Emergency and Essential Access While Locked
Even while your device is locked, you can still call your dealer directly using the "Call Dealer" button shown on the lock screen, and you can always place a genuine emergency call (police, ambulance, fire) — these are never blocked, regardless of payment status.

5. Unlock Turnaround
Once your dealer confirms your payment, your device will be unlocked within 24 hours. If it is not, contact NexLock support directly using the details in Section 9.

6. What You Cannot Do
While your loan is active, you cannot uninstall the NexLock Agent app, factory reset this device, or disable its background-restriction protections. These exist solely to keep the device recoverable in case of non-payment, and do not restrict your normal use of the device otherwise.

Attempting a factory reset will lock this device. Unlocking it afterward requires contacting your dealer, and can take 24–72 hours. If you have a genuine need to reset this device (for example, before selling it after your loan is paid off), contact your dealer first — they can do this safely, without triggering a lock.

7. Wrongful Locks
If your device is locked while your payment is genuinely up to date, this is a wrongful lock. Contact your dealer first; if unresolved within 24 hours, contact NexLock support directly (Section 9). Where a lock was applied in error, we will ensure it is reversed immediately and reported back to you.

8. End of Loan, Foreclosure, and Cooling-Off
Once your EMI loan is fully paid — including if you choose to foreclose/prepay it early[, subject to any foreclosure terms in your loan agreement] — your dealer will release this device, permanently removing all NexLock management and restrictions. [State here whether a cooling-off/cancellation window applies, and any foreclosure charges, per your dealer's loan agreement.]

9. Grievance Redressal
If you have a complaint about a lock/unlock action or how your information is handled:
Step 1: Contact your dealer directly.
Step 2: If unresolved within 7 days, contact NexLock's Grievance Redressal Officer: [Name], [email], [phone].
Step 3: If still unresolved, you may approach the Reserve Bank of India's Integrated Ombudsman Scheme at https://cms.rbi.org.in.

10. Agreement
By tapping "I Agree," you confirm you have read and separately accept: (a) that your device information will be collected as described in the Privacy Policy, and (b) these Terms & Conditions, as a condition of continuing to use this financed device.`,
};

export const nexlockSupportContact = {
  supportEmail: "support@nexusdig.in",
  supportPhone: "7710070322",
};

export const defaultLockReason =
  "This device has been locked due to an overdue EMI payment. Contact your dealer to resolve this and unlock your device.";
