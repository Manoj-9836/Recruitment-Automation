# Interview scheduling

## Local Zoom sign-in with PKCE

Zoom requires a numeric loopback address and a separate public client for local HTTP redirects. The confidential development client ID and the hostname `localhost` can produce Zoom error 4700 even when the URLs shown in Marketplace match. See [Zoom's public client and loopback requirements](https://developers.zoom.us/docs/integrations/PKCE/).

1. In Zoom Marketplace open the user-managed General App and select **Development**. Turn on **Use Public Client OAuth**. Keep the existing confidential client settings for HTTPS.
2. Save this URL on the **public client** and in the shared **OAuth allow list**. The confidential client's redirect field alone does not configure the public client.

   ```text
   http://127.0.0.1:8000/api/v1/integrations/zoom/redirect
   ```

3. Copy the separate **Public Client ID** into `backend/.env`. Keep the existing `ZOOM_CLIENT_ID` and `ZOOM_CLIENT_SECRET` values. HireFlow uses the secret locally for encryption of saved Zoom credentials. The public client exchange and refresh send no client secret.

   ```dotenv
   ZOOM_PUBLIC_CLIENT_ID=your_public_client_id
   ZOOM_REDIRECT_URI=http://127.0.0.1:8000/api/v1/integrations/zoom/redirect
   ```

4. Restart the API on `127.0.0.1:8000`. Open HireFlow at `http://localhost:5173` on the same computer and use **Settings → Zoom → Connect**. Close any previous OAuth popups first. A fresh attempt generates its own random verifier and state. HireFlow posts a one-use ticket to the local API on 127.0.0.1. That host sets a separate cookie for each popup and checks it on the Zoom return. If your frontend uses a custom port, set FRONTEND_BASE_URL to that exact origin. Google Calendar continues to use its own redirect URL.
5. If Settings reports a missing ID, confirm the public and confidential client IDs are different and restart the API after saving the file. For error 4700, check the public client's URL and the selected development app. A local HTTP callback needs no custom hostname, certificate or tunnel.

## Optional HTTPS alternative for Windows

Use this only if you choose the confidential client flow with a local HTTPS hostname. Update both the Marketplace and backend URLs together as described in steps 3–4 below. The helper forwards the browser to HireFlow on port 8000 for the original cookie and one-time state checks.

### Windows setup with the included helper

The local name `zoom.hireflow.test` needs a Windows hosts entry. If you see `DNS_PROBE_FINISHED_NXDOMAIN`, open PowerShell in the repository root and run this once under the Windows account you use for HireFlow.

```powershell
.\backend\scripts\Start-ZoomCallback.ps1 -Setup
```

The script asks for administrator approval to add the single local hostname if needed. For a new installation it generates a 90-day server certificate exclusively for `zoom.hireflow.test` and requests trust in the current user's certificate store. Confirm the displayed hostname and thumbprint before approving. The private key stays under `%LOCALAPPDATA%\HireFlow\certs`. Existing certificate files are preserved. No tunnel or mkcert installation is required for this method.

Keep the terminal open. Visit [the callback health check](https://zoom.hireflow.test:8443/health) in the same browser. A successful response contains `hireflow-zoom-callback`. If the browser reports a certificate warning, stop and check the local trust configuration. Then open HireFlow at `http://localhost:5173` and start a fresh **Settings → Zoom → Connect** attempt. Do not reload a previous authorization callback.

On subsequent runs, start the helper with `.\backend\scripts\Start-ZoomCallback.ps1` without the setup flag. For renewal or removal, stop the helper, review the installed certificate in `certmgr.msc` under **Trusted Root Certification Authorities → Certificates** and remove only the exact HireFlow certificate after checking its thumbprint. Move the two generated files out of `%LOCALAPPDATA%\HireFlow\certs` to a private backup before rerunning setup. Remove the tagged hosts entry if uninstalling. The Zoom app settings are listed in steps 3–4 below.

### Manual alternative using mkcert

1. Open Notepad as Administrator, open `C:\Windows\System32\drivers\etc\hosts` (select All files), and add the following line once. Save the existing file without adding a `.txt` extension.

   ```text
   127.0.0.1 zoom.hireflow.test
   ```

2. Install [mkcert for Windows](https://github.com/FiloSottile/mkcert#windows). If you already use Chocolatey, its command is `choco install mkcert`. Run the following in PowerShell under the same Windows account you use for HireFlow. The first command installs a locally trusted development certificate authority. Only do this on a machine where you are permitted to manage local trust. Keep the CA private key and certificate key private.

   ```powershell
   mkcert -install
   $certDir = Join-Path $env:LOCALAPPDATA 'HireFlow\certs'
   New-Item -ItemType Directory -Force -Path $certDir | Out-Null
   mkcert -cert-file "$certDir\zoom.pem" -key-file "$certDir\zoom-key.pem" zoom.hireflow.test
   ```

3. In [Zoom Marketplace](https://marketplace.zoom.us/), open **Manage → Created Apps → your app → Development → Basic Information → OAuth Information**. Use the following exact URL for both **OAuth Redirect URL** and **OAuth Allow List**, then save. Check the app's development client ID is the one configured on the server. Keep strict matching enabled.

   ```text
   https://zoom.hireflow.test:8443/api/v1/integrations/zoom/redirect
   ```

4. The local `backend/.env` should contain the following line. This override applies to Zoom only. Leave `BACKEND_BASE_URL` at `http://localhost:8000` for the local helper. Restart the backend after editing the file.

   ```dotenv
   ZOOM_REDIRECT_URI=https://zoom.hireflow.test:8443/api/v1/integrations/zoom/redirect
   ```

5. Run this from the repository root in a separate PowerShell terminal whenever you need to connect or reconnect Zoom. Leave it open until the popup closes.

   ```powershell
   .\.venv\Scripts\python.exe backend\scripts\zoom_callback.py
   ```

6. Open HireFlow at `http://localhost:5173` in the same browser on this PC. Select **Settings → Zoom → Connect**. Use the admin's scheduling account on Zoom. Opening the callback directly lacks OAuth state, so it cannot connect an account. If a certificate warning appears, stop and check the local certificate and hostname before proceeding. If the Zoom error still shows `localhost`, restart the correct backend and start a new connection.

Stop the helper with Ctrl+C after setup. To undo the local setup, remove the hosts entry and the local Zoom override, then remove the certificate files you generated. Use `mkcert -uninstall` only if the local CA is no longer used for other projects. In production, use your deployed HTTPS API callback and skip this local setup.

## Deployment

1. Install `backend/requirements.txt` and run the project's Alembic upgrades through `021_interview_accounts`. Restart the API and serve the new frontend build. The API also creates missing tables on database initialization.
2. Configure `BACKEND_BASE_URL`, `FRONTEND_BASE_URL`, `CANDIDATE_PORTAL_URL` and a persistent, unique `JWT_SECRET_KEY`. Use HTTPS in production. The OAuth callback and the API request that starts the connection must share a browser cookie host. With a same-origin proxy, use the public proxy URL for the callback. For local HTTP development, follow the PKCE setup above.
3. Configure `ZOOM_CLIENT_ID` and `ZOOM_CLIENT_SECRET` for a user-authorized OAuth app. For a deployed server register the full HTTPS API callback in both Zoom fields and remove any local redirect override. Allow `user:read:user`, `meeting:write:meeting` and `meeting:delete:meeting` in the [Zoom app scopes](https://developers.zoom.us/docs/integrations/oauth-scopes-granular/). Allow the scheduling admin to authorize the application.
4. Enable the Google Calendar API and configure a web OAuth client with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Register `{BACKEND_BASE_URL}/api/v1/integrations/google-calendar/redirect`. Grant access to the intended users in the OAuth consent configuration. Request `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/calendar.freebusy` and `https://www.googleapis.com/auth/calendar.events.owned`. See [Calendar authorization scopes](https://developers.google.com/workspace/calendar/api/auth).
5. Set `SMTP_SERVER`, `SMTP_PORT`, `SMTP_SENDER_EMAIL` and `SMTP_SENDER_PASSWORD` for authenticated STARTTLS delivery. Keep secrets on the API server. Never put them into frontend environment variables.

Provider tokens are encrypted per HireFlow role, email, and provider. Changing a provider secret or the JWT secret requires reconnection. Previously shared Zoom and Calendar credentials do not grant access to individual accounts. Disconnect removes the saved grant in HireFlow. Users can also revoke provider access in their Google or Zoom account settings.

## Booking

1. In the admin workspace, connect Zoom and Google Calendar in **Settings**. Reconnect both once if they were linked before admin scheduling was introduced. The earlier admin grants lacked Zoom meeting management and Google free/busy access.
2. Allow [Join Before Host](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0082131) for scheduled meetings. HireFlow requests a unique meeting ID, a passcode embedded in the invitation link, entry five minutes early and no waiting room for each session. Organization policies can override these options. HireFlow accepts Zoom's [documented join windows](https://developers.zoom.us/docs/api/meetings/) of Anytime, 5, 10 or 15 minutes. The interviewer can still only select **Start** from five minutes before each session, and the candidate must wait for **Start**. Keep the raw participant URL private. Zoom may accept anyone who has it during this window. The HireFlow waiting screen controls when candidates receive that URL.
3. Assign HR and technical interviewers to the role. Recruiters use **My availability** for busy times. Their personal calendars are never queried for new bookings. In **Interviews**, select an eligible candidate and refresh connections after setup. **Check availability** searches the next ten weekdays from 09:00 to 17:30 India time. It checks the admin calendar, the interviewers' busy times, and existing reservations. HireFlow reserves one session at a time for the same Zoom account.
4. **Book & notify** rechecks availability, creates four 45-minute meetings on the booking admin's Zoom and adds them to that admin's primary calendar. The candidate and admin receive the full schedule. Interviewers receive their assigned sessions. Candidate invitations and their Add to Google Calendar links point to the signed-in HireFlow room for the specific session. Candidates can reply to the sender to request a change. Recruiter email links open Assignments.
5. In **Assignments**, the assigned recruiter can select **Start** from five minutes before a booked session until its scheduled end. The API verifies the current assignment and time, records Start for this booking, then returns the Zoom participant link. The signed-in candidate sees **Waiting for interviewer** until Start. The page checks for changes automatically. Other sessions stay locked, and a replacement booking gets new room identifiers. The recruiter's click releases access before Zoom confirms attendance. The admin can stay out of the call. Host controls require [alternative host privileges](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0082130). HireFlow never shares the organizer's private start URL.
6. A failed scheduling attempt keeps created Zoom meetings. **Booking paused** shows the saved meeting IDs. HireFlow releases slot reservations and tries to remove any incomplete Google Calendar entries. Invitations wait until the complete booking is saved. A mail failure after booking is reported separately. Check the affected inboxes before sending existing links to authorized recipients.
7. Confirming **Reopen loop** explicitly cancels the meetings and removes associated calendar events using the original organizer. Older bookings still belong to their original interviewer. If those legacy credentials have been revoked, the original organizer may need to cancel manually. If any cancellation fails, HireFlow unpublishes the loop, keeps its time slots reserved and lists the outstanding meetings and events. **Retry cancellation** retries only those items. If the organizer already removed them outside HireFlow, verify each item in the original account before selecting **Confirm manual cancellation**. That action releases the reservations without making any provider requests. Previously sent direct Zoom URLs can bypass the HireFlow waiting screen. Cancel and rebook those sessions if they need the new access rules.


## If Zoom blocks a booking

Sign in to the [Zoom web portal](https://zoom.us/profile/setting) using the account connected in admin Settings. Check **Settings > Meeting** for the specific option named in the booking error.

- **Waiting Room** must be off for the HireFlow meetings so nobody needs to admit the interviewer. Keep the passcode enabled. HireFlow still controls when the candidate receives the Zoom link.
- **Allow participants to join before host** must be on under **Schedule Meeting**. Leave **Participants can join** at five minutes if available.
- **Personal Meeting ID** must be off for scheduled interviews. Each session needs an automatically generated meeting ID.

For a locked option, ask the Zoom account owner to review [account and group restrictions](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0082131) for the scheduling account. If no meeting was created, use **Book & notify** after the change.

## Retry a paused booking

- Choose **Retry booking** with the same organizer and schedule. HireFlow rechecks availability, reuses saved Zoom meetings and creates only missing sessions. If Calendar cleanup failed, check the organizer's calendar for partial entries first.
- If Zoom applied incompatible settings when creating a meeting, correct the saved meeting in Zoom before retrying. Keep the scheduled time and duration unchanged. Rechecking a corrected meeting requires the [Zoom Get a meeting permission](https://developers.zoom.us/docs/api/meetings/) (`meeting:read:meeting`). To use this option, enable the scope in Zoom Marketplace, include it in `ZOOM_OAUTH_SCOPES` and reconnect Zoom. Retrying a Calendar failure with already validated links needs no new scope.
- To change the schedule, or if a retained meeting was removed or cannot be verified, **Detach from draft** clears the saved references in HireFlow. The original meetings stay in Zoom. A new booking will create new IDs. Review the old meetings in Zoom to avoid confusion.
- If HireFlow cannot confirm a database commit or Zoom timed out before returning an ID, check the planner and both provider accounts before retrying. Only meetings with known IDs can be tracked in the draft.
