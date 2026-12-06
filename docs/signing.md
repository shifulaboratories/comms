# Signing the installers

Comms ships three installers from GitHub Releases:

| Installer                                    | Built by                            | Without signing, people see                                                            |
| -------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------- |
| Comms for Mac (`.dmg`, the server)           | `.github/workflows/mac-app.yml`     | "Apple could not verify…", then System Settings → Privacy & Security → **Open Anyway** |
| Comms Desktop for Mac (`.dmg`, team app)     | `.github/workflows/desktop-app.yml` | the same, and the app can't update itself                                              |
| Comms Desktop for Windows (`.exe`, team app) | `.github/workflows/desktop-app.yml` | "Windows protected your PC", then **More info → Run anyway**                           |

Signing is already wired into both workflows. It switches on by itself as soon
as the secrets below exist in the repository. No code change is needed.

The account steps need a real person's identity and a card, so the repo
owner does them. Start both identity checks on the same day: they are the
slow part (Apple: up to a few days, Microsoft: 1 to 30 business days).

## Time and cost at a glance

|                     | Apple (both Mac apps)                                                             | Microsoft (Windows app)                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Service             | Apple Developer Program                                                           | Azure Artifact Signing (formerly Trusted Signing)                                                                       |
| Cost                | $99 a year                                                                        | Basic plan, about $10 a month (check the [pricing page](https://azure.microsoft.com/pricing/details/artifact-signing/)) |
| Identity check      | Instant to ~2 days as an individual; longer as a company (needs a D-U-N-S number) | 1 to 30 business days                                                                                                   |
| Who can sign up     | Anyone                                                                            | Companies in the US, Canada, EU, UK and some other countries; individuals in the US or Canada only                      |
| Name shown to users | Your name, or the company name if you enroll as a company                         | The name on the identity check                                                                                          |

Pick "company" on both if Comms should show up as the company rather than a
person. It is slower but you can't rename later without redoing it.

---

## Part 1: Apple (Developer ID and notarization)

One certificate signs both Mac apps. You need a Mac for step 3.

### 1. Join the Apple Developer Program

1. Go to <https://developer.apple.com/programs/enroll/> and sign in with the
   Apple ID that should own the company's apps (not the shared iMessage
   Apple ID on the Mac mini).
2. Choose **Individual** or **Organization**. Organization needs a
   [D-U-N-S number](https://developer.apple.com/support/D-U-N-S/) for the
   company; look it up first, it is free.
3. Pay the $99. Wait for the "Welcome to the Apple Developer Program" email.

### 2. Find your Team ID

<https://developer.apple.com/account> → **Membership details** → **Team ID**
(10 letters and numbers, like `A1B2C3D4E5`). This is `NOTARY_TEAM_ID`.

### 3. Create the Developer ID Application certificate (on a Mac)

Only the Account Holder can create this certificate.

1. On the Mac, open **Xcode** → **Settings** → **Accounts**, add the Apple ID,
   select the team, click **Manage Certificates…**, click **+** and choose
   **Developer ID Application**.
   (No Xcode? Use Keychain Access → Certificate Assistant → **Request a
   Certificate From a Certificate Authority**, save to disk, then upload it at
   <https://developer.apple.com/account/resources/certificates/add> under
   **Developer ID Application** and double-click the downloaded file.)
2. Open **Keychain Access** → **login** keychain → **My Certificates**. You
   should see `Developer ID Application: Your Name (A1B2C3D4E5)` with a
   private key under it.
3. Copy that full name exactly. This is `MACOS_CODESIGN_IDENTITY`.
4. Right-click it → **Export…** → format **Personal Information Exchange
   (.p12)** → save as `developer-id.p12`. Pick a strong password; this is
   `MACOS_CERTIFICATE_PASSWORD`.
5. In Terminal, turn the file into text and copy it:

   ```bash
   base64 -i developer-id.p12 | pbcopy
   ```

   What's now on the clipboard is `MACOS_CERTIFICATE_P12`.

Keep `developer-id.p12` somewhere safe (a password manager), then delete the
loose copy.

### 4. Make an app-specific password for notarization

1. Go to <https://account.apple.com> → **Sign-In and Security** →
   **App-Specific Passwords** → **+**.
2. Name it `Comms notarization`. Copy the password it shows
   (`abcd-efgh-ijkl-mnop`). This is `NOTARY_PASSWORD`.
3. The Apple ID's email is `NOTARY_APPLE_ID`.

---

## Part 2: Windows (Azure Artifact Signing)

Microsoft's own signing service. No hardware token, nothing to renew by hand,
and the build signs straight from GitHub Actions.

### 1. Azure account and subscription

1. Sign in at <https://portal.azure.com> (create a free account if needed; it
   asks for a card).
   Signing up as an individual developer? The Azure billing account must be
   type **Individual**, with your legal name and address exactly as on your ID.
2. Search **Subscriptions** → your subscription → **Settings** →
   **Resource providers** → find **Microsoft.CodeSigning** → **Register**.

### 2. Create the signing account

1. Search **Artifact Signing Accounts** → **Create**.
2. Resource group: new, `comms-signing`. Name: e.g. `commssigning` (letters
   and numbers, globally unique). Region: one near you, such as **East US**.
   Pricing tier: **Basic**.
3. After it's created, open it and copy the **Account URI** from Overview,
   such as `https://eus.codesigning.azure.net`. This is
   `AZURE_SIGNING_ENDPOINT`. The account name is `AZURE_SIGNING_ACCOUNT`.

### 3. Verify your identity (the slow part)

1. On the signing account, **Access control (IAM)** → **Add role
   assignment** → **Artifact Signing Identity Verifier** → assign it to
   yourself. (Without it the **New identity** button is greyed out.)
2. **Identity validations** → **New identity** → **Public** → **Organization**
   or **Individual Developer**. Fill in the legal name, address and website
   exactly as they appear on official documents.
3. Wait for the status to say **Completed**. Microsoft may email asking for
   documents; answer quickly, it resets the clock otherwise.

### 4. Create the certificate profile

1. **Certificate profiles** → **Create** → **Public Trust**.
2. Name: `comms` → this is `AZURE_SIGNING_PROFILE`.
3. Choose the completed identity validation and click **Create**.
4. The profile shows the certificate's **Subject Name**, like
   `CN=Shifu Laboratories LLC, O=Shifu Laboratories LLC, …`. The text after
   `CN=` (here `Shifu Laboratories LLC`) is `AZURE_SIGNING_PUBLISHER`. It
   must match exactly, or Windows auto-update refuses the update.

### 5. A login for GitHub Actions

1. Search **App registrations** → **New registration** → name
   `comms-github-signing` → **Register**.
2. From its Overview copy **Directory (tenant) ID** → `AZURE_TENANT_ID` and
   **Application (client) ID** → `AZURE_CLIENT_ID`.
3. **Certificates & secrets** → **New client secret** → expiry 24 months →
   copy the **Value** (not the ID) → `AZURE_CLIENT_SECRET`. Put a reminder in
   your calendar for a month before it expires.
4. Back on the signing account → **Access control (IAM)** → **Add role
   assignment** → **Artifact Signing Certificate Profile Signer** → **User,
   group, or service principal** → select `comms-github-signing` → assign.

### What signing does and doesn't do on Windows

A signed installer shows your name instead of "Unknown publisher" and can't be
tampered with. SmartScreen may still warn on the first few hundred downloads
of each new version until Microsoft has seen enough of them; this is
reputation, not a setup problem, and it fades on its own. You can speed it up
by submitting the signed `.exe` at <https://www.microsoft.com/wdsi/filesubmission>
as a software developer.

---

## Part 3: Paste everything into GitHub

Open <https://github.com/shifulaboratories/comms/settings/secrets/actions>.

**Secrets tab** → **New repository secret**, once for each:

| Name                         | Value                                              | From             |
| ---------------------------- | -------------------------------------------------- | ---------------- |
| `MACOS_CERTIFICATE_P12`      | the long base64 text                               | Apple step 3.5   |
| `MACOS_CERTIFICATE_PASSWORD` | the .p12 export password                           | Apple step 3.4   |
| `MACOS_CODESIGN_IDENTITY`    | `Developer ID Application: Your Name (A1B2C3D4E5)` | Apple step 3.3   |
| `NOTARY_APPLE_ID`            | the Apple ID email                                 | Apple step 4.3   |
| `NOTARY_TEAM_ID`             | `A1B2C3D4E5`                                       | Apple step 2     |
| `NOTARY_PASSWORD`            | the app-specific password                          | Apple step 4.2   |
| `AZURE_TENANT_ID`            | Directory (tenant) ID                              | Windows step 5.2 |
| `AZURE_CLIENT_ID`            | Application (client) ID                            | Windows step 5.2 |
| `AZURE_CLIENT_SECRET`        | client secret **Value**                            | Windows step 5.3 |

**Variables tab** (same page, next tab) → **New repository variable**. These
aren't secret, so they go here, not under Secrets:

| Name                      | Example                             |
| ------------------------- | ----------------------------------- |
| `AZURE_SIGNING_ENDPOINT`  | `https://eus.codesigning.azure.net` |
| `AZURE_SIGNING_ACCOUNT`   | `commssigning`                      |
| `AZURE_SIGNING_PROFILE`   | `comms`                             |
| `AZURE_SIGNING_PUBLISHER` | `Shifu Laboratories LLC`            |

You can add the Apple half and the Windows half on different days. Each
platform signs as soon as its own secrets are there.

(The workflow also accepts a classic Windows certificate as
`WINDOWS_CERTIFICATE_PFX` / `WINDOWS_CERTIFICATE_PASSWORD`, but certificates
issued since 2023 live on hardware tokens and can't be exported to a file, so
Azure is the practical choice.)

## Part 4: Check it worked

1. **Actions** tab → **Mac app** and **Desktop app** → **Run
   workflow** on `main`.
2. In the Mac app log, the build step should say `Signing with
Developer ID Application: …` and then notarize and staple. In the Desktop
   app log, the Mac job shows `signing` with your identity and a notarizing
   step, and the Windows job installs the
   `TrustedSigning` module and signs each file.
3. Download the artifacts and open them on a Mac and a PC: the Mac apps open
   with a double-click; the Windows installer shows your name as publisher
   (right-click → Properties → **Digital Signatures**).
4. Then publish the next release (`v*` tag) as usual. Releases made before the
   secrets existed stay unsigned; publish a new version rather than re-running
   an old one.

## When something fails

| Error in the log                                             | Fix                                                                                                                                             |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `security: SecKeychainItemImport: MAC verification failed`   | `MACOS_CERTIFICATE_PASSWORD` doesn't match the .p12                                                                                             |
| `no identity found` / `Developer ID Application … not found` | `MACOS_CODESIGN_IDENTITY` differs from the name in Keychain, or the .p12 was exported without its private key (export from **My Certificates**) |
| notarytool `HTTP status code: 401`                           | wrong `NOTARY_APPLE_ID` / `NOTARY_PASSWORD`, or an expired app-specific password                                                                |
| notarization `Invalid`                                       | open the log link it prints; usually an unsigned helper inside the app. Send it to whoever maintains the build                                  |
| Azure `403 Forbidden`                                        | the app registration is missing the **Certificate Profile Signer** role on the signing account                                                  |
| Azure `401` / `AADSTS7000215`                                | `AZURE_CLIENT_SECRET` is the secret ID instead of its Value, or it expired                                                                      |
| Windows updates refused after signing                        | `AZURE_SIGNING_PUBLISHER` doesn't match the certificate's CN exactly                                                                            |
