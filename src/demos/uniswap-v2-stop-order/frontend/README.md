# Stop Order Frontend

Run the new local control service from the repo root:

```bash
npm run start:ui
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173).

What this gives you:

- the upgraded single-page `Demo / Operator` UI
- local `/api/*` endpoints for previewing and executing create / trigger actions
- static asset hosting from the same Node server, so the frontend can call the local service without CORS setup

Notes:

- the server reads `.env` at the repo root
- `Approve` still uses the connected browser wallet
- `Create Order` and `Trigger Demo` execute through the local Node control service
- `Create Order` already deploys the order-specific Reactive contract and repairs subscriptions
