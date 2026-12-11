// The app's form checks must give the same answer as the server (backend tests
// test_account_requests.py, "code-review fixes" section).
import {
  ADDRESS_COPY,
  USERNAME_COPY,
  contactNameProblem,
  businessNameProblem,
  emailProblem,
  line1Problem,
  line2Problem,
  placeProblem,
  tidy,
  usernameProblem,
} from "./formChecks";

describe("names", () => {
  it.each(["रवि १२", "रवि।", "Raví́́", "رضا"])("refuses %s like the server", (name) => {
    expect(contactNameProblem(name)).not.toBeNull();
  });

  it.each(["रवि कुमार", "ಶ್ರೀನಿವಾಸ", "Ramesh‌Kumar", "D’Souza"])("accepts %s", (name) => {
    expect(contactNameProblem(name)).toBeNull();
  });

  it("reads curly apostrophes and long dashes as plain ones", () => {
    expect(tidy("D’Souza — Sons")).toBe("D'Souza - Sons");
    expect(businessNameProblem("Ravi — Sons")).toBeNull();
  });
});

describe("address limits keep the whole address within 500 characters", () => {
  it("allows 120 / 100 / 50 and refuses one more", () => {
    expect(line1Problem("1".repeat(5) + "a".repeat(115))).toBeNull();
    expect(line1Problem("a".repeat(121))).toBe(ADDRESS_COPY.lineLong(120));
    expect(line2Problem("b".repeat(100))).toBeNull();
    expect(line2Problem("b".repeat(101))).toBe(ADDRESS_COPY.lineLong(100));
    expect(placeProblem("c".repeat(50), "city or town")).toBeNull();
    expect(placeProblem("c".repeat(51), "city or town")).toBe(ADDRESS_COPY.lineLong(50));
  });
});

describe("usernames", () => {
  it.each(["admin1", "support_team", "the.official", "myhelpdesk"])("refuses %s as a shop word", (name) => {
    expect(usernameProblem(name)).toBe(USERNAME_COPY.reserved);
  });

  it.each(["ravi.", "ravi_", "ra..vi", "ra__vi", "ra._vi"])("refuses %s for its dots or underscores", (name) => {
    expect(usernameProblem(name)).toBe(USERNAME_COPY.ending);
  });

  it("still accepts a normal name with one dot", () => {
    expect(usernameProblem("Ravi.Stores")).toBeNull();
  });
});

describe("e-mail", () => {
  it("accepts the shortest real address", () => {
    expect(emailProblem("a@b.in")).toBeNull();
  });
});
