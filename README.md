# Cafemug Kitchen delivery

Use Node.js 24.18 (tested) with built-in SQLite. No package manager, external database, payment keys or build step.

From the project directory run `node server.mjs`. Open http://localhost:3000/order.html or choose Tap for Delivery on the existing homepage. Use localhost exactly, including the configured port. Opening the file directly or using static hosting will not work. Ctrl+C stops the server. Run `node --test test.mjs` for isolated in-memory HTTP tests.

## Local walkthrough

1. Choose a dish. Enter a name and ten-digit phone number. This creates a 12-hour browser session. Signing out ends access. Matching contact details never recover a previous session. All options cost ₹1 with no minimum. Choose a kitchen and enter the delivery address. Use cash locally.
2. To provision local staff, POST JSON with handle, phone and password (12–128 characters) to /api/register from the local origin with Content-Type application/json. Verify the account owner and stop the server before promoting the lowercase handle.

       node server.mjs role KITCHEN_USERNAME kitchen
       node server.mjs role PARTNER_USERNAME driver

   Restart the server. Role changes invalidate existing sessions. Use the same command with role customer to remove staff access. Active orders must be completed before role changes. There are no default logins. Keep database and shell access restricted to administrators.
3. Sign in with the registered phone number and password at /admin for kitchen or /delivery for drivers. Kitchen staff see both branches, order contents and totals without customer contacts. Start preparing, mark ready, then choose the verified delivery partner and dispatch. Each step requires the current state. The server records the actor and time in history.
4. Only the assigned driver sees the delivery address, name and phone while out for delivery. The customer may optionally click Share my live location and approve browser permission. Keep the page active. GPS updates every 10 seconds, with a 30-second server expiry. Stop sharing revokes the grant. Closing the page attempts to stop updates. Delivery clears access immediately on the server. Views poll every four seconds. Coordinates appear as text to avoid sending them to a map provider. No partner tracking or background location service.
5. At handoff, the assigned partner collects the displayed cash amount and confirms both collection and delivery. This is a manual record for cash orders. For verified prepaid orders confirm handoff only. The order disappears from their dashboard. The customer sees Delivered.

## Configuration and limits

- The server binds to 127.0.0.1. PORT defaults to 3000. For phones or public use put a trusted HTTPS reverse proxy in front of it and set ORIGIN to the exact public origin without a trailing slash. For example in PowerShell set `$env:ORIGIN='https://cafe.example.org'` before starting Node. HTTPS enables Secure cookies and browser geolocation outside localhost. Use a single server process. Sessions last 12 hours. Location grants, points and sign-in throttling are in memory. Reverse proxy users share the backend IP limit of 20 auth attempts per minute. Configure per-client throttling at the edge.
- Keep data/cafe.sqlite and its sidecar files private, backed up and on encrypted storage. Never serve the repository as a static directory. Order records persist until administratively removed. Establish retention, deletion, backup, recovery and staff offboarding procedures before real use. No password recovery, phone verification, cancellation or reassignment UI.
- menu.mjs is a selected delivery menu transcribed from Menu/Menu1.jpg and Menu/Menu2.jpg. Photos represent categories. Confirm availability, prices, delivery coverage and hours for both branches before accepting orders. Both branches share one menu and kitchen queue. No automatic hours, stock, delivery radius, extra fees or tax calculation. Restart after editing. Totals are checked server-side. Bag contents are temporary.
- The existing marketing homepage retains its independent third-party scripts, links and forms. Local orders do not sync to external marketplaces, POS or messaging services. For production isolate the storefront from third-party scripts on a dedicated origin. No deployment is included.



## Supabase database option

The server targets the existing homepage project fhfovjylmtpcpqdklbrd. node server.mjs loads .env.supabase automatically when present. An explicit CAFE_DB overrides this. Without either configuration, the server uses SQLite. These stores are independent. No rows are copied automatically. Switch before taking real orders.

1. Already applied to Cafemug. For a fresh project, apply supabase.sql once in the project's SQL Editor with project owner access. It creates the private cafemug schema and a server-only public.cafemug_api function. The public schema must be available through the Data API. Existing website tables are untouched.
2. If missing, copy .env.supabase.example to .env.supabase. Put an existing server secret key (sb_secret_...) from the project's API Keys settings in SUPABASE_SECRET_KEY. Keep this file local, private and out of version control. Never paste secrets into chat, browser code or the homepage. The public anon key cannot run this function.
3. Stop the SQLite server and run node --env-file=.env.supabase server.mjs from this directory. Expect "Supabase connected" after a successful RPC health check. Missing keys or connection errors stop startup. Use the same environment file for staff changes, e.g. node --env-file=.env.supabase server.mjs role kitchen1 kitchen.
4. Check records under the cafemug schema in Table Editor. Accounts use the app's phone/password authentication, not Supabase Auth. Order dashboards continue to poll every four seconds. GPS stays in server memory. SMS verification is not configured.

Tests use SQLite and simulated Supabase responses. They do not modify a hosted project.


## Partner registration and admin

Staff sign in with phone and password. The two portals use separate cookies. Admin can assign a partner before preparation or at dispatch. The dashboard polls every four seconds. Drivers see customer data only after dispatch.

## Razorpay

For Supabase apply payment.sql once after supabase.sql (both already applied to Cafemug). Use RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in the ignored .env.supabase file. Current keys are live. Never use live checkout for testing. The server recomputes prices, binds the provider order to the customer and cart, checks the checkout signature and verifies captured INR funds with Razorpay before recording a prepaid order. If confirmation fails, keep the tab open and retry verification. There is no automatic webhook reconciliation. Check interrupted payments in the merchant dashboard against orders.payment_id before retrying or refunding. SQLite supports cash only.

## Personal Vercel demo

node build.mjs generates demo-dist. Only publish the demo files with the rewrites and headers from vercel.json. /delivery simulates a partner account, /admin approves and dispatches. Switch views in the same tab. No real orders or payment keys are connected. Commercial hosting requires a suitable plan and a separate backend deployment.

The cafemug-e-commerce.vercel.app preview opens on the original homepage. Visit /order.html, /delivery and /admin in the same browser profile. Sample orders and partner approval use localStorage across tabs. Clear site data to reset. Preview sign-ins are per tab. The preview has no live accounts, GPS, Razorpay charges or franchise submissions. Run node demo-test.mjs to check the simulated workflow.

## Live cafemug-e-commerce deployment

The public domain now uses the Node API with Supabase and live Razorpay. The preview build above is separate. Production uses the public/ directory for index.html, order.html, store.mjs, menu.mjs, store.css and the media folders. It uses server.mjs, razor.mjs, supabase.mjs and menu.mjs at the project root, api/[action].mjs as api/[action].js, Node 24 ES modules, and vercel.production.json as vercel.json. Do not replace production with the demo build. Keep SUPABASE_SECRET_KEY, RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET sensitive and production-only. Apply production.sql after payment.sql on new databases only.

Live Razorpay checkout accepts payments even when no kitchen account exists. Cash on delivery opens automatically when at least one verified kitchen account exists. This checks assignment, not online presence. Verify the operator and grant access with node server.mjs role USERNAME kitchen. Sign in again at /admin. Use the same command with driver for verified delivery staff. The account must have no open customer orders when promoted.

In production, pending checkout details are held for recovery in Supabase and pruned on new checkout after seven days. The browser stores provider order references for verification on return. No webhook is configured. Reconcile interrupted transactions manually if needed. Production location updates use a private unlogged table, expire after 30 seconds and are removed on status polling, logout or delivery. Local SQLite still uses in-memory GPS.

### Delivery pins and checkout
Apply dropoff.sql once after production.sql for Supabase deployments. The connected production database already has this migration. On HTTPS or localhost, Use current location requests a high-accuracy browser position. The map preview sends coordinates to OpenStreetMap. Check the accuracy estimate and confirm the pin or continue with a written address alone. Live sharing during delivery requires separate consent. The assigned rider can open the pin in Maps. Delivery completion clears the pin.
Razorpay Checkout receives the customer name and Indian mobile number with +91 for prefill. The provider may still request verification.

Apply quick.sql once after dropoff.sql for guest sessions, role-specific logins, assignment and orders below ₹500. Already applied in production. With GPS permission the browser sends coordinates to Photon for the nearest street or place and OpenStreetMap for the preview. If lookup fails the address and coordinates still work.

Tap Choose on map or Use current location. Tap, pan, drag the marker or use arrow keys. Deliver here saves the chosen coordinates for checkout. Reopen to edit before ordering. Public Photon and OpenStreetMap services are best effort. If a street cannot be resolved the UI shows coordinates.
