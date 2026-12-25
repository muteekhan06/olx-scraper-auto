const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");

const { COOKIE_NAME, createSessionToken } = require("../api/_lib/auth");
const runLahoreHandler = require("../api/run-lahore");

function createMockReq(body, sessionCookie) {
  const req = new EventEmitter();
  req.method = "POST";
  req.headers = {
    cookie: sessionCookie ? `${COOKIE_NAME}=${encodeURIComponent(sessionCookie)}` : ""
  };
  process.nextTick(() => {
    req.emit("data", JSON.stringify(body));
    req.emit("end");
  });
  return req;
}

function createMockRes() {
  const headers = {};
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const res = {
    statusCode: 200,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    end(payload) {
      res.body = payload ? JSON.parse(payload) : null;
      res.headers = headers;
      resolveDone(res);
    }
  };
  return { res, done };
}

test("run-lahore rejects unfiltered scrape requests", async () => {
  const prevSecret = process.env.SESSION_SECRET;
  const prevPat = process.env.GITHUB_PAT;
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";
  process.env.GITHUB_PAT = "ghp_test_token";

  const token = createSessionToken("admin", process.env.SESSION_SECRET);
  const req = createMockReq(
    {
      areas: ["dha_defence", "johar_town"],
      maxPages: 2,
      maxListings: 15,
      filterTokens: "",
      customSearchUrl: ""
    },
    token
  );
  const { res, done } = createMockRes();

  try {
    await runLahoreHandler(req, res);
    await done;
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Apply at least one filter/i);
  } finally {
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
    if (prevPat === undefined) delete process.env.GITHUB_PAT;
    else process.env.GITHUB_PAT = prevPat;
  }
});

test("run-lahore dispatches workflow when specific filters are applied", async () => {
  const prevSecret = process.env.SESSION_SECRET;
  const prevPat = process.env.GITHUB_PAT;
  const prevFetch = global.fetch;

  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";
  process.env.GITHUB_PAT = "ghp_test_token";

  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(null, { status: 204 });
  };

  const token = createSessionToken("admin", process.env.SESSION_SECRET);
  const req = createMockReq(
    {
      areas: ["dha_defence"],
      maxPages: 2,
      maxListings: 15,
      filterTokens: "price_min_1000000,price_max_5000000,make_eq_toyota,color_eq_white",
      customSearchUrl: ""
    },
    token
  );
  const { res, done } = createMockRes();

  try {
    await runLahoreHandler(req, res);
    await done;
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(calls.length, 1);
    assert.match(
      calls[0].url,
      /\/actions\/workflows\/lahore_daily_scrape\.yml\/dispatches$/
    );
    const dispatched = JSON.parse(calls[0].options.body);
    assert.equal(dispatched.inputs.areas, "dha_defence");
    assert.equal(
      dispatched.inputs.filter_tokens,
      "price_min_1000000,price_max_5000000,make_eq_toyota,color_eq_white"
    );
  } finally {
    global.fetch = prevFetch;
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
    if (prevPat === undefined) delete process.env.GITHUB_PAT;
    else process.env.GITHUB_PAT = prevPat;
  }
});
