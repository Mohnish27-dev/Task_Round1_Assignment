import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { configureStore } from "@reduxjs/toolkit";
import { getSession } from "../src/utils/Auth/session.js";
import { percentage } from "../src/utils/Hiring/hiringUtils.js";
import { getRoleRedirectPath } from "../src/utils/Auth/authUtils.js";

// Resolve the app's @ alias under Node's test runner without starting Next.
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith("@/")
      ? new URL("../src/" + specifier.slice(2) + ".js", import.meta.url).href
      : specifier, context);
  },
});
const { default: hiring, fetchHiring, submitProfiles, updateProfile } = await import("../src/redux/features/Hiring/hiringSlice.js");
const { default: api } = await import("../src/utils/Axios/AxiosInstance.js");
const makeStore = () => configureStore({ reducer: { hiring } });

test("displayed scores stay on the same side of badge thresholds", () => {
  assert.deepEqual([0.499, 0.5, 0.749, 0.75, 1].map(percentage),
    ["49.9%", "50%", "74.9%", "75%", "100%"]);
});

test("server session ignores a client-supplied role and rejects expired tokens", async t => {
  const cookies = new Map([["role", { value: "HIRING_MANAGER" }]]);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
  assert.equal(await getSession(cookies), null);
  assert.equal(fetch.mock.callCount(), 0);
  cookies.set("access_token", { value: "expired" });
  assert.equal(await getSession(cookies), null);
  assert.deepEqual(fetch.mock.calls[0].arguments[1].headers, { Cookie: "access_token=expired" });
  assert.equal(getRoleRedirectPath("HIRING_MANAGER"), "/hiring-manager/openings");
  assert.equal(getRoleRedirectPath("IT_VENDOR"), "/vendor/openings");
});

test("out-of-order responses, duplicate loads and late write refreshes cannot replace the current query", async t => {
  const store = makeStore();
  const detail = "/vendor/openings/123";
  const list = "/vendor/openings?page=1";
  let resolveDetail;
  const get = t.mock.method(api, "get", query => query === detail
    ? new Promise(resolve => { resolveDetail = resolve; })
    : Promise.resolve({ data: { openings: [] } }));
  const first = store.dispatch(fetchHiring({ query: detail }));
  await store.dispatch(fetchHiring({ query: detail }));
  await store.dispatch(fetchHiring({ query: list }));
  resolveDetail({ data: { profiles: [] } });
  await first;
  await store.dispatch(fetchHiring({ query: detail, refresh: true }));
  assert.equal(get.mock.callCount(), 2);
  const { hiring } = store.getState();
  assert.equal(hiring.query, list);
  assert.equal(hiring.isLoading, false);
  assert.deepEqual(hiring.data, { openings: [] });
});

test("submit one ordered batch to the backend, keeping tickets and files out of Redux", async t => {
  const store = makeStore();
  const files = [new File(["a"], "first.pdf"), new File(["bc"], "second.pptx")];
  const post = t.mock.method(api, "post", async () => ({ data: { ticket: "private-ticket" } }));
  await store.dispatch(submitProfiles({ openingId: "abc", files })).unwrap();
  const [presign, upload] = post.mock.calls.map(call => call.arguments);
  assert.equal(presign[0], "/vendor/openings/abc/profiles/presign");
  assert.deepEqual(presign[1].files, [{ name: "first.pdf", size: 1 }, { name: "second.pptx", size: 2 }]);
  assert.equal(upload[0], "/vendor/openings/abc/profiles/upload");
  assert.equal(upload[1].get("ticket"), "private-ticket");
  assert.deepEqual(upload[1].getAll("files").map(file => file.name), ["first.pdf", "second.pptx"]);
  assert.doesNotMatch(JSON.stringify(store.getState()), /ticket|first\.pdf/);
});

test("a failed background refresh keeps the page, and revisiting a route fetches again", async t => {
  const store = makeStore();
  const query = "/hiring-manager/openings/1/profiles";
  const loaded = { profiles: [{ id: 1 }] };
  const replies = [() => ({ data: loaded }), () => { throw { response: { status: 500 } }; }, () => ({ data: { profiles: [] } })];
  const get = t.mock.method(api, "get", async () => replies.shift()());
  await store.dispatch(fetchHiring({ query }));
  await store.dispatch(fetchHiring({ query, refresh: true, polling: true }));
  assert.deepEqual(store.getState().hiring.data, loaded);
  assert.match(store.getState().hiring.error, /Could not load/);
  await store.dispatch(fetchHiring({ query }));
  assert.equal(get.mock.callCount(), 3);
  assert.deepEqual(store.getState().hiring.data, { profiles: [] });
  assert.equal(store.getState().hiring.error, null);
});

test("a confirmed decision shows before the next refresh, and a rejected one changes nothing", async t => {
  const store = makeStore();
  const profiles = [{ id: 1, status: "SUBMITTED" }, { id: 2, status: "SUBMITTED" }];
  t.mock.method(api, "get", async () => ({ data: { profiles } }));
  const post = t.mock.method(api, "post", async () => ({}));
  t.mock.method(api, "delete", async () => ({}));
  await store.dispatch(fetchHiring({ query: "/hiring-manager/openings/1/profiles" }));
  await store.dispatch(updateProfile({ id: 1, action: "shortlist" }));
  assert.deepEqual(store.getState().hiring.data.profiles.map(p => p.status), ["SHORTLISTED", "SUBMITTED"]);
  post.mock.mockImplementation(async () => { throw { response: { status: 409, data: { message: "Already reviewed." } } }; });
  await store.dispatch(updateProfile({ id: 2, action: "reject" }));
  assert.equal(store.getState().hiring.data.profiles[1].status, "SUBMITTED");
  assert.equal(store.getState().hiring.saveError, "Already reviewed.");
  await store.dispatch(updateProfile({ id: 2, action: "delete" }));
  assert.deepEqual(store.getState().hiring.data.profiles.map(p => p.id), [1]);
  assert.equal(store.getState().hiring.saving, false);
});
