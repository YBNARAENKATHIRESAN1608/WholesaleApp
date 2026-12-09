import { describe, expect, it } from "vitest";
import { findSecrets } from "./check-secrets.mjs";

const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (claims) => `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}.c2lnbmF0dXJl`;

describe("check-secrets", () => {
  it("finds a legacy service_role JWT, whose role is only visible once decoded", () => {
    const bundle = `const key="${jwt({ iss: "supabase", ref: "abc", role: "service_role" })}";`;
    expect(bundle).not.toContain("service_role");
    expect(findSecrets(bundle)).toEqual(["service_role JWT"]);
  });

  it("finds a service_role JWT without a signature part, among other text", () => {
    const bundle = `a.b.c; x=1; t="${jwt({ role: "service_role" }).replace(/\.[^.]*$/, ".")}"`;
    expect(findSecrets(bundle)).toEqual(["service_role JWT"]);
  });

  it("lets the public anon JWT and ordinary dotted text through", () => {
    const bundle = `k="${jwt({ role: "anon" })}"; v="1.2.3"; o=a.eyJnotbase64!.c; m=obj.method.call`;
    expect(findSecrets(bundle)).toEqual([]);
  });

  it("still finds the plain-text patterns, and never returns the matched text", () => {
    const found = findSecrets("x=sb_secret_ABCDEFGH123; SUPABASE_SERVICE_ROLE_KEY");
    expect(found).toEqual(["sb_secret_<key>", "SUPABASE_SERVICE", "SERVICE_ROLE_KEY"]);
    expect(found.join(" ")).not.toContain("ABCDEFGH123");
  });
});
