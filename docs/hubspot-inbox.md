# HubSpot's inbox

Answer your texts from HubSpot's own inbox. New texts arrive there, replies written there go out as
iMessage, and replies written in Comms show up there too.

It is **off until an admin connects it**. If you only want contacts, deals and texts on the
timeline, the [HubSpot app with a service key](hubspot.md) is simpler and is all you need.

You need:

- a [public address](connect.md#a-public-address) for your Comms;
- HubSpot **Sales Hub or Service Hub Professional** or higher, which custom channels require;
- a computer with [Node.js](https://nodejs.org), once: HubSpot only lets you make apps with its
  command line tool.

## Connect it

### 1. Make the app

Comms talks to HubSpot directly, through a private app in your own account. It needs no review.

1. In Comms, open **Settings → Admin → Apps → Other inboxes** and click **Connect** next to HubSpot.
   It shows a file called `app-hsmeta.json`, filled in for your Comms. Click **Copy**.
2. In a terminal, install HubSpot's tool, sign in, and create a project:

   ```bash
   npm install -g @hubspot/cli@latest
   hs account auth
   hs project create
   ```

   Choose **App**, then private distribution, then **OAuth**, with no features.

3. Replace everything in the project's `src/app/app-hsmeta.json` with what you copied.
4. In the project's folder, run `hs project upload`, then `hs project open`.
5. Click the app. On **Distribution**, click **Add approved account(s)** and add your HubSpot
   account.
6. On **Auth**, copy the client ID and client secret into Comms.

### 2. Sign in

Click **Save and sign in** and approve your account. HubSpot warns that the app is unverified: it is
your own. This also turns on the [HubSpot app](hubspot.md) if you hadn't. If it already uses a
service key, it keeps using that.

### 3. Answer from HubSpot's inbox

1. Open the HubSpot connection under **Other inboxes**.
2. Enter the **app ID**, which HubSpot shows with your app, and your **developer API key** from
   **Development → Keys → Developer API key**. Click **Set up channel**. Comms uses the key once and
   doesn't keep it.
3. Choose the HubSpot inbox, enter your iMessage number or email, and click **Add channel**.
4. Switch the connection on.

HubSpot can start conversations too, so Comms
[limits first messages](connect.md#limits-on-texting-strangers) to people who never wrote to you.

## If something's wrong

- **"HubSpot answered 401" or "403" when setting up the channel**: the developer API key or app ID
  belongs to another account, or your plan doesn't include custom channels.
- **Your Comms moved to a new address**: change `redirectUrls` in `app-hsmeta.json`, upload it again,
  then open the connection and click **Update channel**.
- Anything else: see [Connecting other inboxes](connect.md#if-somethings-wrong).
