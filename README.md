# Zelosify Task Monorepo

This monorepo is maintained for task and assessment purposes.

It contains:

- `Zelosify-Backend` for backend services and APIs
- `Zelosify-Frontend` for frontend application code

The repository is intended to organize and submit task-related implementation work in one place.

## Contract hiring module

IT vendors browse their tenant's contract openings and submit candidate profiles (PDF or PPTX). Each submission is scored by a tool-calling agent on Groq. Hiring managers see the recommendation for their own openings and shortlist or reject.

| | |
|---|---|
| Vendor | http://localhost:5173/vendor/openings |
| Hiring manager | http://localhost:5173/hiring-manager/openings |
| Architecture, API and operations | [Zelosify-Backend/README.md](Zelosify-Backend/README.md) |
| Frontend notes | [Zelosify-Frontend/README.md](Zelosify-Frontend/README.md) |

## Local setup

Follow "How to Execute Our Codebase" for Docker, Keycloak and both `.env` files. The steps below are what this module adds. You also need a [Groq API key](https://console.groq.com/keys).

1. In `Zelosify-Backend/Server/.env`, keep the values from the setup guide and add `GROQ_API_KEY`. The variables are listed in [.env.example](Zelosify-Backend/Server/.env.example). Without the key, uploads work but every recommendation is marked unavailable.

2. From `Zelosify-Backend/Server`, create the tables and the demo tenant, then start the API.

   ```sh
   npm ci
   npm run prisma:generate
   npm run prisma:deploy
   npm run seed
   npm run dev
   ```

   The seed prints the `tenantId` of "Bruce Wayne Corp".

3. Register two users with `POST http://localhost:5000/api/v1/auth/register`, as the guide describes, using that `tenantId`: one with the role `HIRING_MANAGER` and one with `IT_VENDOR`. Scan each returned QR code with an authenticator app.

4. Run `npm run seed` again. It now adds 12 openings for the hiring manager. It is safe to repeat.

5. From `Zelosify-Frontend`, run `npm ci` and `npm run dev`. Sign in at http://localhost:5173/login.

## Changes to the original code

The module lives in new files. These existing files were extended. The lock file and the three READMEs were updated to match. No other existing file was changed.

| File | Change |
|---|---|
| `Server/src/index.ts` | Loads `.env` first, mounts the new routes, and starts the file transfer and the recommendation queue |
| `Server/prisma/schema.prisma` | Adds the opening, profile and staged file models and their relations |
| `Server/src/scripts/seedOpenings.ts` | Fills in the empty seed function |
| `Server/package.json` | Adds scripts and the two PPTX packages below |
| `Server/docker-compose.yml` | Uses `postgres:17`, because `postgres:latest` (18 and later) refuses to start with the configured data path |
| `Frontend/src/middleware.js`, `utils/Auth/authUtils.js` | Send both roles to their openings page and protect `/hiring-manager` |
| `Frontend/src/redux/core/store.js`, `SideBar/Routes/ItemRoutes.jsx`, `package.json` | Register the hiring slice, the menu entries and a test script |

The brief requires PPTX resumes, which no package in the project can read. `fflate` (unzip) and `fast-xml-parser` were already installed as dependencies of other packages, so declaring them at the same versions downloads nothing new.

## License & Usage

This repository is proprietary and confidential. It is provided **solely for Zelosify's internship assessment**. See [LICENSE.md](LICENSE.md).

- Public visibility is permitted **only** so Zelosify can review your submission.
- Do **not** share, promote, or list this project on LinkedIn, resumes, portfolios, or any other platform.
- Make the repository private or delete it within **30 days** after your submission.

Regards,
Zelosify Team
