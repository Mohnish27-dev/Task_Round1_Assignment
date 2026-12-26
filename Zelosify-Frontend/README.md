# Zelosify contract hiring frontend

Run the backend and provision accounts as described in the [repository setup](../README.md). This app uses Next.js, React and Redux Toolkit. Use Node 22.15 or later for the Node test runner.

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173/login). Sign in with your assigned credentials and the code from your authenticator app. Vendors land on `/vendor/openings` and hiring managers on `/hiring-manager/openings`. The account menu includes sign out.

Set `NEXT_PUBLIC_BACKEND_URL=http://localhost:5000/api/v1` in `.env` before starting or building, as in the setup guide. Use the same hostname for the app and API so the HTTP-only session cookie reaches both. The API accepts requests from `http://localhost:5173` only. Keep credentials and storage configuration on the backend.

## Verification

```sh
npm test
npm run build
npm start
```

The tests cover session validation, stale requests, duplicate loads and multipart submission with a mocked HTTP client. The production server runs on port 5173. Stop the development server before starting production.

## Using the workspace

- Vendors can search by title or location, open a role and submit up to five PDF or PPTX files per batch, each at most 5 MiB. Pending submissions can be deleted.
- Managers can review their openings and preview files. The list refreshes while recommendations are processing. The backend provides the badge, score, confidence, explanation and processing time. If processing fails, the profile stays available for manual review.
- PDFs use the browser's PDF viewer. PowerPoint previews show extracted slide text. Files are retrieved through the backend.
- A list with over 50 loaded rows renders only the visible rows and a small buffer. The API paginates longer lists.
