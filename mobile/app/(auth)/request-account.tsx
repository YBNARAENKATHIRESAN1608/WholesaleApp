// Request an account (UI-SPEC A3, AUTH-08, D-13). A new shop tells us about itself and chooses its own
// username and password. Sending it grants NOTHING: the owner must accept the request first. The client
// rules below only save a round trip; the server checks everything again and stays the authority.
// Field rules follow the owner's retailer-onboarding checklist (Phase 3 testing): src/lib/formChecks.ts.
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getSavedForm, submitRequest, type RequestSubmission } from "../../src/api/requests";
import { SelectField } from "../../src/components/SelectField";
import { useToast } from "../../src/components/Toast";
import { Button, Callout, PasswordField, ScreenHeader, Text, TextField } from "../../src/components/ui";
import { ApiError, COPY as API_COPY, errorMessage } from "../../src/lib/api";
import {
  businessNameProblem,
  contactNameProblem,
  emailProblem,
  GSTIN_COPY,
  gstinProblem,
  line1Problem,
  line2Problem,
  phoneDigits,
  phoneProblem,
  pincodeProblem,
  placeProblem,
  usernameProblem,
  USERNAME_COPY,
} from "../../src/lib/formChecks";
import { GSTIN_PATTERN, GST_STATES, stateName } from "../../src/lib/gstStates";
import { OFFLINE_CODE } from "../../src/lib/online";
import { colors, space } from "../../src/theme/tokens";

type FieldKey =
  | "business_name"
  | "contact_name"
  | "phone"
  | "email"
  | "gst_registered"
  | "gstin"
  | "address_line1"
  | "address_line2"
  | "area"
  | "city"
  | "district"
  | "state_code"
  | "pincode"
  | "username"
  | "password"
  | "confirm"
  | "privacy";

/** Top to bottom, as on screen: the first invalid one gets focus. */
const FIELD_ORDER: readonly FieldKey[] = [
  "business_name",
  "contact_name",
  "phone",
  "email",
  "gst_registered",
  "gstin",
  "address_line1",
  "address_line2",
  "area",
  "city",
  "district",
  "state_code",
  "pincode",
  "username",
  "password",
  "confirm",
  "privacy",
];

/** Every value on the form, plus the honeypot, which is state only and never drawn. */
type Values = Record<FieldKey, string> & { website: string };
type Errors = Partial<Record<FieldKey, string>>;

const EMPTY: Values = {
  business_name: "",
  contact_name: "",
  phone: "",
  email: "",
  gst_registered: "",
  gstin: "",
  address_line1: "",
  address_line2: "",
  area: "",
  city: "",
  district: "",
  state_code: "",
  pincode: "",
  username: "",
  password: "",
  confirm: "",
  privacy: "",
  website: "",
};

const MIN_PASSWORD = 10;
const MAX_PASSWORD_BYTES = 72; // the API limit (bcrypt)

const MESSAGES = {
  state: "Choose state.",
  passwordEmpty: "Enter password.",
  passwordShort: "At least 10 characters.",
  passwordLong: "That password is too long. Use 72 characters or fewer.",
  passwordWeak: "Choose a stronger password: at least 10 characters, not easy to guess.",
  confirmEmpty: "Enter your password again.",
  mismatch: "The two passwords do not match.",
  privacy: "Tick the box to agree before sending.",
  usernameTaken: "That username is already taken. Choose another.",
  closed: "We cannot take new requests right now. Please call the shop.",
  tooMany: "You have sent too many requests. Try again in an hour.",
  checkFields: "Some details were not accepted. Check the marked fields and send again.",
  checkField: "Check this field.",
} as const;

/**
 * The version of the notice text below, sent with every request as the consent the person saw (D-20).
 * ANY change to the notice text needs a new version here AND in the server's allow-list
 * (backend account_requests), or the server refuses the request.
 */
export const PRIVACY_NOTICE_VERSION = "2026-12-10";

const PRIVACY_NOTICE =
  "We use these details only to review your request and to run your account: orders, invoices and delivery. " +
  "Only the shop owner and staff can see them. They are never sold or shared for advertising. " +
  "To see, correct or remove your details, contact the shop.";

const STATE_OPTIONS = GST_STATES.map((state) => ({ value: state.code, label: state.name }));
const GST_OPTIONS = [
  { value: "yes", label: "Yes, GST registered" },
  { value: "no", label: "No, not GST registered" },
] as const;

/** Length in UTF-8 bytes, as the API counts it (Hermes has no guaranteed TextEncoder). */
function byteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** The message for one field, or undefined when it is fine. Used on leaving a field and on Send. */
function fieldProblem(key: FieldKey, values: Values): string | undefined {
  const problem = (() => {
    switch (key) {
      case "business_name":
        return businessNameProblem(values.business_name);
      case "contact_name":
        return contactNameProblem(values.contact_name);
      case "phone":
        return phoneProblem(values.phone);
      case "email":
        return emailProblem(values.email);
      case "gst_registered":
        return values.gst_registered === "" ? GSTIN_COPY.registeredEmpty : null;
      case "gstin":
        return gstinProblem(values.gstin, values.state_code, values.gst_registered);
      case "address_line1":
        return line1Problem(values.address_line1);
      case "address_line2":
        return line2Problem(values.address_line2);
      case "area":
        return placeProblem(values.area, "area or locality");
      case "city":
        return placeProblem(values.city, "city or town");
      case "district":
        return placeProblem(values.district, "district");
      case "state_code":
        return values.state_code === "" ? MESSAGES.state : null;
      case "pincode":
        return pincodeProblem(values.pincode);
      case "username":
        return usernameProblem(values.username);
      case "password":
        if (values.password === "") return MESSAGES.passwordEmpty;
        if (values.password.length < MIN_PASSWORD) return MESSAGES.passwordShort;
        if (byteLength(values.password) > MAX_PASSWORD_BYTES) return MESSAGES.passwordLong;
        return null;
      case "confirm":
        if (values.confirm === "") return values.password === "" ? MESSAGES.confirmEmpty : MESSAGES.mismatch;
        return values.confirm !== values.password ? MESSAGES.mismatch : null;
      case "privacy":
        return values.privacy === "yes" ? null : MESSAGES.privacy;
    }
  })();
  return problem ?? undefined;
}

interface Validation {
  errors: Errors;
  /** The body to send, present only when there is no error. */
  clean: RequestSubmission | null;
}

function validate(values: Values): Validation {
  const errors: Errors = {};
  for (const key of FIELD_ORDER) {
    const problem = fieldProblem(key, values);
    if (problem) errors[key] = problem;
  }
  if (Object.keys(errors).length > 0) return { errors, clean: null };
  const registered = values.gst_registered === "yes";
  const gstin = values.gstin.trim().toUpperCase().replace(/\s/g, "");
  const line2 = values.address_line2.trim();
  return {
    errors,
    clean: {
      business_name: values.business_name.trim(),
      contact_name: values.contact_name.trim(),
      phone: phoneDigits(values.phone),
      email: values.email.trim(),
      gst_registered: registered,
      gstin: registered ? gstin : null,
      address_line1: values.address_line1.trim(),
      address_line2: line2 === "" ? null : line2,
      area: values.area.trim(),
      city: values.city.trim(),
      district: values.district.trim(),
      state_code: values.state_code,
      pincode: values.pincode.replace(/ /g, ""),
      username: values.username.trim().toLowerCase(),
      password: values.password,
      privacy_accepted: true,
      privacy_notice_version: PRIVACY_NOTICE_VERSION,
      website: values.website,
    },
  };
}

const SERVER_FIELD: Record<string, FieldKey> = {
  business_name: "business_name",
  contact_name: "contact_name",
  phone: "phone",
  email: "email",
  gst_registered: "gst_registered",
  gstin: "gstin",
  address_line1: "address_line1",
  address_line2: "address_line2",
  area: "area",
  city: "city",
  district: "district",
  state_code: "state_code",
  pincode: "pincode",
  username: "username",
  password: "password",
  privacy_accepted: "privacy",
};

/**
 * The server writes its own field messages in the same plain words as the app ("Value error, ..."),
 * so those are shown as sent. Anything else (a type or length error from the framework) gets a
 * plain fallback; the password keeps the app's wording.
 */
function serverFieldMessage(field: FieldKey, serverText: string): string {
  if (field === "password") return /at most/i.test(serverText) ? MESSAGES.passwordLong : MESSAGES.passwordShort;
  if (field === "state_code") return MESSAGES.state;
  if (serverText.startsWith("Value error, ")) return serverText.slice("Value error, ".length);
  return MESSAGES.checkField;
}

/** The fields a 422 names, mapped from the end of each error's `loc` (for example ["body", "email"]). */
function fieldErrorsFrom(error: ApiError): Errors {
  const body = error.extra as { detail?: unknown } | undefined;
  const items = Array.isArray(body?.detail) ? (body.detail as { loc?: unknown; msg?: unknown }[]) : [];
  const found: Errors = {};
  for (const item of items) {
    const loc = Array.isArray(item.loc) ? item.loc : [];
    const field = SERVER_FIELD[String(loc[loc.length - 1])];
    if (field && !found[field]) found[field] = serverFieldMessage(field, typeof item.msg === "string" ? item.msg : "");
  }
  return found;
}

/** A section title, so the long form reads as four short parts. */
function Section({ title }: { title: string }) {
  return (
    <Text role="heading" accessibilityRole="header" style={{ marginTop: space.sm }}>
      {title}
    </Text>
  );
}

function Checkbox({
  checked,
  onToggle,
  label,
  error,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  error?: string;
}) {
  return (
    <View style={{ gap: space.xs }}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={label}
        hitSlop={8}
        style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48 }}
      >
        <Ionicons
          name={checked ? "checkbox" : "square-outline"}
          size={28}
          color={error ? colors.destructive : colors.accent}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <Text role="bodyStrong" style={{ flex: 1 }}>
          {label}
        </Text>
      </Pressable>
      {error ? (
        <Text role="small" color={colors.destructive} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export default function RequestAccountScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { prefill } = useLocalSearchParams<{ prefill?: string }>();

  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // One key for this submission, sent again on every retry until the server answers 201 (WR-03), so
  // a request whose answer was lost on a slow network is answered again instead of "username taken".
  const submissionKey = useRef<string>(randomUUID());

  const scrollRef = useRef<ScrollViewInstance>(null);
  const inputs = useRef<Partial<Record<FieldKey, TextInputInstance | null>>>({});
  const positions = useRef<Partial<Record<FieldKey, number>>>({});

  // "Apply again": fill the form from the phone. The passwords and the privacy tick are never
  // saved, so they start blank. A form saved by an older app version may lack the newer fields.
  useEffect(() => {
    if (prefill !== "1") return;
    let active = true;
    void getSavedForm().then((saved) => {
      if (!active || !saved) return;
      setValues((current) => ({
        ...current,
        business_name: saved.business_name ?? "",
        contact_name: saved.contact_name ?? "",
        phone: saved.phone ?? "",
        email: saved.email ?? "",
        gst_registered: saved.gst_registered === true ? "yes" : saved.gst_registered === false ? "no" : saved.gstin ? "yes" : "",
        gstin: saved.gstin ?? "",
        address_line1: saved.address_line1 ?? "",
        address_line2: saved.address_line2 ?? "",
        area: saved.area ?? "",
        city: saved.city ?? "",
        district: saved.district ?? "",
        state_code: saved.state_code ?? "",
        pincode: saved.pincode ?? "",
        username: saved.username ?? "",
        password: "",
        confirm: "",
        privacy: "",
      }));
    });
    return () => {
      active = false;
    };
  }, [prefill]);

  // A field is checked when the person leaves it (if it has something in it), and from then on
  // as they type, so a fixed mistake clears at once. Empty required fields are named on Send.
  const touched = useRef<Set<FieldKey>>(new Set());

  /** Fields whose answer depends on this one. */
  const DEPENDENTS: Partial<Record<FieldKey, FieldKey[]>> = {
    password: ["confirm"],
    state_code: ["gstin"],
    gst_registered: ["gstin"],
    gstin: ["state_code"],
  };

  const recheck = (next: Values, keys: FieldKey[]) => {
    setErrors((current) => {
      const updated = { ...current };
      for (const key of keys) {
        if (!touched.current.has(key) && !current[key]) continue;
        const problem = fieldProblem(key, next);
        if (problem) updated[key] = problem;
        else delete updated[key];
      }
      return updated;
    });
  };

  const set = (key: FieldKey) => (text: string) => {
    let next = { ...values, [key]: text };
    // A full, valid GSTIN fills in its state when none is chosen yet; a chosen state is never changed.
    if (key === "gstin" && next.state_code === "") {
      const gstin = text.trim().toUpperCase();
      if (GSTIN_PATTERN.test(gstin) && stateName(gstin.slice(0, 2)) !== "") {
        next = { ...next, state_code: gstin.slice(0, 2) };
      }
    }
    setValues(next);
    recheck(next, [key, ...(DEPENDENTS[key] ?? [])]);
  };

  /** A choice (a select or the tick box) counts as left at once. */
  const choose = (key: FieldKey) => (value: string) => {
    touched.current.add(key);
    set(key)(value);
  };

  const leave = (key: FieldKey) => {
    if (values[key].trim() === "" && !errors[key]) return;
    touched.current.add(key);
    const problem = fieldProblem(key, values);
    setErrors((current) => {
      const updated = { ...current };
      if (problem) updated[key] = problem;
      else delete updated[key];
      return updated;
    });
  };

  const goLogin = () => router.dismissTo("/login");

  const scrollTo = (key: FieldKey) => {
    const y = positions.current[key];
    if (y !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, y - space.md), animated: true });
  };

  const focusField = (key: FieldKey) => {
    scrollTo(key);
    inputs.current[key]?.focus?.();
  };

  const focusFirst = (found: Errors) => {
    const first = FIELD_ORDER.find((key) => found[key]);
    if (first) focusField(first);
  };

  /** Common props of a text field: its value, its error, its place in the form and the keyboard's Next key. */
  const bind = (key: FieldKey, next?: FieldKey) => ({
    value: values[key],
    onChangeText: set(key),
    error: errors[key],
    inputRef: (el: TextInputInstance | null) => {
      inputs.current[key] = el;
    },
    onFocus: () => scrollTo(key),
    onBlur: () => leave(key),
    ...(next ? { returnKeyType: "next" as const, onSubmitEditing: () => focusField(next) } : {}),
  });

  const place = (key: FieldKey, node: ReactNode) => (
    <View
      key={key}
      onLayout={(event) => {
        positions.current[key] = event.nativeEvent.layout.y;
      }}
    >
      {node}
    </View>
  );

  async function send() {
    if (pending) return;
    const { errors: found, clean } = validate(values);
    for (const key of FIELD_ORDER) touched.current.add(key);
    setErrors(found);
    setFormError(null);
    if (!clean) {
      focusFirst(found);
      return;
    }

    setPending(true);
    try {
      await submitRequest(clean, submissionKey.current);
      submissionKey.current = randomUUID(); // done: a later submission is a new one
      router.replace("/request-status");
    } catch (error) {
      if (error instanceof ApiError && error.code === OFFLINE_CODE) {
        toast.show(API_COPY.offline, { tone: "error" });
      } else if (error instanceof ApiError && error.status === 409) {
        setErrors({ username: MESSAGES.usernameTaken });
        focusField("username");
      } else if (error instanceof ApiError && error.status === 422 && error.code === "weak_password") {
        // The account service refused this password under its own rules (WR-04): fixable here.
        setErrors({ password: MESSAGES.passwordWeak });
        focusField("password");
      } else if (error instanceof ApiError && error.status === 422) {
        const fromServer = fieldErrorsFrom(error);
        if (Object.keys(fromServer).length > 0) {
          setErrors(fromServer);
          focusFirst(fromServer);
        } else {
          setFormError(MESSAGES.checkFields);
        }
      } else if (error instanceof ApiError && error.status === 503 && error.code === "requests_closed") {
        // Only the queue being full is "requests closed"; any other 503 (a busy database, the rate
        // limiter's store, a proxy) falls through to the generic server message below (IN-09).
        setFormError(MESSAGES.closed);
      } else if (error instanceof ApiError && error.status === 429) {
        setFormError(MESSAGES.tooMany);
      } else {
        setFormError(errorMessage(error));
      }
    } finally {
      setPending(false);
    }
  }

  const registered = values.gst_registered === "yes";

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.cream, paddingTop: insets.top }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScreenHeader title="Request an account" backLabel="log in" onBack={goLogin} />
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: space.md,
          paddingTop: space.sm,
          paddingBottom: insets.bottom + space.lg,
          gap: space.md,
        }}
      >
        <View style={{ gap: space.xs }}>
          <Text role="body">
            Tell us about your shop. The shop owner will check your request. You can log in once it is accepted.
          </Text>
          <Text role="small" muted>
            * Required
          </Text>
        </View>

        <Section title="Business" />
        {place(
          "business_name",
          <TextField
            label="Business name"
            required
            hint="Your shop or business name."
            autoCapitalize="words"
            autoComplete="organization"
            maxLength={150}
            {...bind("business_name", "contact_name")}
          />,
        )}
        {place(
          "contact_name",
          <TextField
            label="Contact person"
            required
            hint="The name of the person we can call."
            autoCapitalize="words"
            autoComplete="name"
            maxLength={100}
            {...bind("contact_name", "phone")}
          />,
        )}
        {place(
          "phone",
          <TextField
            label="Mobile number"
            required
            hint="Exactly 10 digits."
            keyboardType="phone-pad"
            autoComplete="tel"
            maxLength={16}
            {...bind("phone", "email")}
          />,
        )}
        {place(
          "email",
          <TextField
            label="E-mail"
            required
            hint="We will e-mail you when your request is accepted."
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            maxLength={254}
            {...bind("email")}
          />,
        )}

        <Section title="GST" />
        {place(
          "gst_registered",
          <SelectField
            label="GST registered?"
            required
            placeholder="Choose Yes or No"
            options={GST_OPTIONS}
            value={values.gst_registered}
            error={errors.gst_registered}
            onChange={choose("gst_registered")}
            onChosen={() => (registered ? inputs.current.gstin?.focus?.() : undefined)}
          />,
        )}
        {registered
          ? place(
              "gstin",
              <TextField
                label="GSTIN"
                required
                hint="15 letters and numbers, as on your GST certificate."
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={15}
                {...bind("gstin", "address_line1")}
                onChangeText={(text) => set("gstin")(text.toUpperCase())}
              />,
            )
          : null}

        <Section title="Address" />
        {place(
          "address_line1",
          <TextField
            label="Door number and street"
            required
            autoComplete="address-line1"
            maxLength={120}
            {...bind("address_line1", "address_line2")}
          />,
        )}
        {place(
          "address_line2",
          <TextField
            label="Landmark or building"
            hint="Optional."
            autoComplete="address-line2"
            maxLength={100}
            {...bind("address_line2", "area")}
          />,
        )}
        {place(
          "area",
          <TextField label="Area or locality" required autoCapitalize="words" maxLength={50} {...bind("area", "city")} />,
        )}
        {place(
          "city",
          <TextField
            label="City or town"
            required
            autoCapitalize="words"
            maxLength={50}
            {...bind("city", "district")}
          />,
        )}
        {place(
          "district",
          <TextField label="District" required autoCapitalize="words" maxLength={50} {...bind("district")} />,
        )}
        {place(
          "state_code",
          <SelectField
            label="State"
            required
            placeholder="Choose state"
            searchLabel="Search states"
            options={STATE_OPTIONS}
            value={values.state_code}
            error={errors.state_code}
            onChange={choose("state_code")}
            onChosen={() => inputs.current.pincode?.focus?.()}
          />,
        )}
        {place(
          "pincode",
          <TextField
            label="PIN code"
            required
            hint="6 digits."
            keyboardType="number-pad"
            autoComplete="postal-code"
            maxLength={7}
            {...bind("pincode", "username")}
          />,
        )}

        <Section title="Login" />
        {place(
          "username",
          <TextField
            label="Username"
            required
            hint={USERNAME_COPY.hint}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username-new"
            maxLength={30}
            {...bind("username", "password")}
          />,
        )}
        {place(
          "password",
          <PasswordField
            label="Password"
            required
            hint="At least 10 characters. Only you will know it."
            autoComplete="new-password"
            {...bind("password", "confirm")}
          />,
        )}
        {place(
          "confirm",
          <PasswordField label="Confirm password" required autoComplete="new-password" {...bind("confirm")} />,
        )}

        <Section title="Your privacy" />
        <Text role="small" muted>
          {PRIVACY_NOTICE}
        </Text>
        {place(
          "privacy",
          <Checkbox
            checked={values.privacy === "yes"}
            onToggle={() => choose("privacy")(values.privacy === "yes" ? "" : "yes")}
            label="I agree to share these details with the shop."
            error={errors.privacy}
          />,
        )}

        {formError ? <Callout tone="error">{formError}</Callout> : null}
        <Button label="Send request" pendingLabel="Sending request…" pending={pending} onPress={() => void send()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
