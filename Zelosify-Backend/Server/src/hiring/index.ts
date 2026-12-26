import { Router, type ErrorRequestHandler, type RequestHandler, type Request, type Response } from "express";
import multer from "multer";
import { ValidationError, validator } from "../utils/validation/validator.js";
import { type Actor, currentActor, HiringError, openingId, profileId } from "./access.js";
import { detailQuery, listOpenings, listQuery, openingDetails } from "./openings.js";
import { changeProfile, preview } from "./profiles.js";
import { maxFileSize } from "./storage.js";
import { presign, submit } from "./submissions.js";
import { maxFiles } from "./ticket.js";

export { readProfileFile } from "./storage.js";

type Handler = (req: Request, res: Response, actor: Actor) => Promise<void>;

function endpoint(handler: Handler): RequestHandler {
  return (req, res, next) => { handler(req, res, res.locals.actor).catch(next); };
}

const previewQuery = validator<{ format?: "text" }>({
  type: "object", additionalProperties: false, properties: { format: { const: "text" } },
});

function routerFor(role: Actor["role"]) {
  const router = Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!req.user) return next(new HiringError(401, "Authentication required."));
    currentActor(req.user.id, role).then(actor => {
      res.locals.actor = actor;
      next();
    }).catch(next);
  });
  router.get("/openings", endpoint(async (req, res, actor) => {
    res.json(await listOpenings(actor, listQuery(req.query)));
  }));
  router.get(["/openings/:id", "/openings/:id/profiles"], endpoint(async (req, res, actor) => {
    res.json(await openingDetails(actor, openingId(req.params.id), detailQuery(req.query)));
  }));
  router.get("/profiles/:id/preview", endpoint(async (req, res, actor) => {
    const { format } = previewQuery(req.query);
    const { file, type } = await preview(actor, profileId(req.params.id), format === "text");
    res.set({
      "Content-Type": type,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": type === "application/pdf" || format === "text" ? "inline" : "attachment",
    }).send(file);
  }));
  return router;
}

const uploadOptions = {
  storage: multer.memoryStorage(),
  limits: {
    files: maxFiles, fileSize: maxFileSize + 1, fields: 1, fieldSize: 256,
    fieldNameSize: 32, parts: maxFiles + 2,
  },
};
const parseFiles = multer(uploadOptions).array("files", maxFiles);

const multipart: RequestHandler = (req, res, next) => {
  parseFiles(req, res, error => {
    if (!error) {
      // Browsers send UTF-8 file names, which the multipart parser reads as Latin-1,
      // and write a double quote as %22.
      for (const file of Array.isArray(req.files) ? req.files : []) {
        file.originalname = Buffer.from(file.originalname, "latin1").toString("utf8").replace(/%22/g, '"');
      }
      return next();
    }
    const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
    next(new HiringError(tooLarge ? 413 : 400, tooLarge ? "Each profile must be at most 5 MiB." : "Invalid upload."));
  });
};

export const vendorRouter = routerFor("IT_VENDOR");
vendorRouter.post("/openings/:id/profiles/presign", endpoint(async (req, res, actor) => {
  const id = openingId(req.params.id);
  const upload = await presign(actor, id, req.body);
  res.json({ ...upload, uploadUrl: req.baseUrl + "/openings/" + id + "/profiles/upload" });
}));
vendorRouter.post("/openings/:id/profiles/upload", multipart, endpoint(async (req, res, actor) => {
  const files = Array.isArray(req.files) ? req.files : [];
  const profiles = await submit(actor, openingId(req.params.id), files, req.body?.ticket);
  res.status(201).json({ profiles });
}));
vendorRouter.delete("/profiles/:id", endpoint(async (req, res, actor) => {
  await changeProfile(actor, profileId(req.params.id), "DELETE");
  res.status(204).end();
}));

export const managerRouter = routerFor("HIRING_MANAGER");
managerRouter.post("/profiles/:id/shortlist", endpoint(async (req, res, actor) => {
  res.json(await changeProfile(actor, profileId(req.params.id), "SHORTLISTED"));
}));
managerRouter.post("/profiles/:id/reject", endpoint(async (req, res, actor) => {
  res.json(await changeProfile(actor, profileId(req.params.id), "REJECTED"));
}));

const handleError: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const failure = error instanceof HiringError ? error
    : error instanceof ValidationError ? new HiringError(400, "Invalid request parameters or file metadata.")
    : error.code === "P2028" ? new HiringError(503, "The service is busy. Please try again.") // no free connection in time
    : new HiringError(500, "Unable to process the request.");
  console.error(JSON.stringify({
    event: "hiring.error", route: req.route?.path, status: failure.status, error: error.name,
    code: typeof error.code === "string" ? error.code : undefined,
  }));
  res.status(failure.status).json({ message: failure.message });
};
vendorRouter.use(handleError);
managerRouter.use(handleError);
