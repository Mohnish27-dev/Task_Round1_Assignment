import { Router, type RequestHandler } from "express";
import { managerRouter, vendorRouter } from "../../hiring/index.js";
import { authenticateUser } from "../../middlewares/auth/authenticateMiddleware.js";
import { authorizeRole } from "../../middlewares/auth/authorizeMiddleware.js";

/**
 * Contract hiring for IT vendors. Mounted at /api/vendor and /api/v1/vendor.
 * @requires IT_VENDOR role
 */
export const vendorHiringRoutes = Router();
vendorHiringRoutes.use(
  authenticateUser as RequestHandler,
  authorizeRole("IT_VENDOR") as RequestHandler,
  vendorRouter
);

/**
 * Contract hiring for hiring managers. Mounted at /api/hiring-manager and /api/v1/hiring-manager.
 * @requires HIRING_MANAGER role
 */
export const managerHiringRoutes = Router();
managerHiringRoutes.use(
  authenticateUser as RequestHandler,
  authorizeRole("HIRING_MANAGER") as RequestHandler,
  managerRouter
);
