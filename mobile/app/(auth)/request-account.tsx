// Request an account (UI-SPEC A3, AUTH-08, D-13). A new shop tells us about itself and chooses its own
// username and password. Sending it grants NOTHING: the owner must accept the request first. The client
// rules below only save a round trip; the server checks everything again and stays the authority.
import { randomUUID } from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View, type TextInput } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getSavedForm, submitRequest, type RequestSubmission } from "../../src/api/requests";
import { SelectField } from "../../src/components/SelectField";
import { useToast } from "../../src/components/Toast";
import { Button, Callout, PasswordField, ScreenHeader, Text, TextField } from "../../src/components/ui";
import { ApiError, COPY as API_COPY, errorMessage } from "../../src/lib/api";
import {
  GSTIN_CHECK_MESSAGE,
  GSTIN_PATTERN,
  GST_STATES,
  gstinChecksumOk,
} from "../../src/lib/gstStates";
import { OFFLINE_CODE } from "../../src/lib/online";
import { colors, space } from "../../src/theme/tokens";

type FieldKey =
  | "business_name"
  | "contact_name"
  | "phone"
  | "email"
  | "gstin"
  | "address"
  | "state_code"
  | "username"
  | "password"
  | "confirm";

/** Top to bottom, as on screen: the first invalid one gets focus. */
const FIELD_ORDER: readonly FieldKey[] = [
  "business_name",
  "contact_name",
  "phone",
  "email",
  "gstin",
  "address",
  "state_code",
  "username",
  "password",
  "confirm",
];

/** Every value on the form, plus the honeypot, which is state only and never drawn. */
type Values = Record<FieldKey, string> & { website: string };
type Errors = Partial<Record<FieldKey, string>>;

const EMPTY: Values = {
  business_name: "",
  contact_name: "",
  phone: "",
  email: "",
  gstin: "",
  address: "",
  state_code: "",
  username: "",
  password: "",
  confirm: "",
  website: "",
};

const MIN_PASSWORD = 10;
const MAX_PASSWORD_BYTES = 72; // the API limit (bcrypt)
const ADDRESS_MAX = 500;
const ADDRESS_COUNTER_FROM = 400;
const USERNAME_RE = /^[a-z0-9_.-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MESSAGES = {
  businessName: "Enter business name.",
  contactName: "Enter contact person.",
  phoneEmpty: "Enter phone.",
  phone: "Enter a 10-digit mobile number.",
  emailEmpty: "Enter e-mail.",
  email: "Enter an e-mail address like name@example.com.",
  address: "Enter address.",
  state: "Choose state.",
  usernameEmpty: "Enter username.",
  username: "Use 3 to 32 letters, numbers, dots, dashes or underscores.",
  passwordEmpty: "Enter password.",
  passwordShort: "At least 10 characters.",
  passwordLong: "That password is too long. Use 72 characters or fewer.",
  passwordWeak: "Choose a stronger password: at least 10 characters, not easy to guess.",
  confirmEmpty: "Enter your password again.",
  mismatch: "The two passwords do not match.",
  usernameTaken: "That username is already taken. Choose another.",
  closed: "We cannot take new requests right now. Please call the shop.",
  tooMany: "You have sent too many requests. Try again in an hour.",
  checkFields: "Some details were not accepted. Check the marked fields and send again.",
} as const;

const STATE_OPTIONS = GST_STATES.map((state) => ({ value: state.code, label: state.name }));

/** Length in UTF-8 bytes, as the API counts it (Hermes has no guaranteed TextEncoder). */
function byteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** "+91 98400 00001" gives "9840000001": the same rules as the server, or null when it is not a mobile number. */
function normalisePhone(value: string): string | null {
  let digits = value.trim().replace(/[ -]/g, "");
  if (digits.startsWith("+91")) digits = digits.slice(3);
  else if (digits.startsWith("91") && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 11) digits = digits.slice(1);
  return /^[0-9]{10}$/.test(digits) ? digits : null;
}

interface Validation {
  errors: Errors;
  /** The body to send, present only when there is no error. */
  clean: RequestSubmission | null;
}

function validate(values: Values): Validation {
  const errors: Errors = {};
  const businessName = values.business_name.trim();
  const contactName = values.contact_name.trim();
  const email = values.email.trim();
  const gstin = values.gstin.trim().toUpperCase();
  const address = values.address.trim();
  const username = values.username.trim().toLowerCase();
  const phone = normalisePhone(values.phone);

  if (businessName === "") errors.business_name = MESSAGES.businessName;
  if (contactName === "") errors.contact_name = MESSAGES.contactName;
  if (values.phone.trim() === "") errors.phone = MESSAGES.phoneEmpty;
  else if (phone === null) errors.phone = MESSAGES.phone;
  if (email === "") errors.email = MESSAGES.emailEmpty;
  else if (!EMAIL_RE.test(email)) errors.email = MESSAGES.email;
  if (address === "") errors.address = MESSAGES.address;
  if (values.state_code === "") errors.state_code = MESSAGES.state;
  if (gstin !== "") {
    const wrongState = values.state_code !== "" && gstin.slice(0, 2) !== values.state_code;
    if (!GSTIN_PATTERN.test(gstin) || wrongState || !gstinChecksumOk(gstin)) {
      errors.gstin = GSTIN_CHECK_MESSAGE;
    }
  }
  if (username === "") errors.username = MESSAGES.usernameEmpty;
  else if (!USERNAME_RE.test(username)) errors.username = MESSAGES.username;
  if (values.password === "") errors.password = MESSAGES.passwordEmpty;
  else if (values.password.length < MIN_PASSWORD) errors.password = MESSAGES.passwordShort;
  else if (byteLength(values.password) > MAX_PASSWORD_BYTES) errors.password = MESSAGES.passwordLong;
  if (values.confirm === "") {
    errors.confirm = values.password === "" ? MESSAGES.confirmEmpty : MESSAGES.mismatch;
  } else if (values.confirm !== values.password) {
    errors.confirm = MESSAGES.mismatch;
  }

  if (Object.keys(errors).length > 0 || phone === null) return { errors, clean: null };
  return {
    errors,
    clean: {
      business_name: businessName,
      contact_name: contactName,
      phone,
      email,
      gstin: gstin === "" ? null : gstin,
      address,
      state_code: values.state_code,
      username,
      password: values.password,
      website: values.website,
    },
  };
}

const SERVER_FIELD: Record<string, FieldKey> = {
  business_name: "business_name",
  contact_name: "contact_name",
  phone: "phone",
  email: "email",
  gstin: "gstin",
  address: "address",
  state_code: "state_code",
  username: "username",
  password: "password",
};

/** The shop's wording for one field the server refused; the e-mail typo suggestion is kept as sent. */
function serverFieldMessage(field: FieldKey, serverText: string): string {
  const text = serverText.replace(/^Value error, /, "");
  switch (field) {
    case "email":
      return text.startsWith("Did you mean") ? text : MESSAGES.email;
    case "phone":
      return MESSAGES.phone;
    case "gstin":
      return GSTIN_CHECK_MESSAGE;
    case "username":
      return MESSAGES.username;
    case "password":
      return /at most/i.test(text) ? MESSAGES.passwordLong : MESSAGES.passwordShort;
    case "state_code":
      return MESSAGES.state;
    case "business_name":
      return MESSAGES.businessName;
    case "contact_name":
      return MESSAGES.contactName;
    default:
      return MESSAGES.address;
  }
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

  const scrollRef = useRef<ScrollView>(null);
  const inputs = useRef<Partial<Record<FieldKey, TextInput | null>>>({});
  const positions = useRef<Partial<Record<FieldKey, number>>>({});

  // "Apply again": fill the form from the phone. The passwords are never saved, so they stay blank.
  useEffect(() => {
    if (prefill !== "1") return;
    let active = true;
    void getSavedForm().then((saved) => {
      if (!active || !saved) return;
      setValues((current) => ({
        ...current,
        business_name: saved.business_name,
        contact_name: saved.contact_name,
        phone: saved.phone,
        email: saved.email,
        gstin: saved.gstin ?? "",
        address: saved.address,
        state_code: saved.state_code,
        username: saved.username,
        password: "",
        confirm: "",
      }));
    });
    return () => {
      active = false;
    };
  }, [prefill]);

  const set = (key: FieldKey) => (text: string) => {
    setValues((current) => ({ ...current, [key]: text }));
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
    inputRef: (el: TextInput | null) => {
      inputs.current[key] = el;
    },
    onFocus: () => scrollTo(key),
    ...(next
      ? { returnKeyType: "next" as const, onSubmitEditing: () => focusField(next) }
      : {}),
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

  const addressLength = values.address.length;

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

        {place(
          "business_name",
          <TextField
            label="Business name"
            required
            autoCapitalize="words"
            autoComplete="organization"
            maxLength={200}
            {...bind("business_name", "contact_name")}
          />,
        )}
        {place(
          "contact_name",
          <TextField
            label="Contact person"
            required
            autoCapitalize="words"
            autoComplete="name"
            maxLength={120}
            {...bind("contact_name", "phone")}
          />,
        )}
        {place(
          "phone",
          <TextField
            label="Phone"
            required
            keyboardType="phone-pad"
            autoComplete="tel"
            maxLength={20}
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
            {...bind("email", "gstin")}
          />,
        )}
        {place(
          "gstin",
          <TextField
            label="GSTIN"
            hint="Leave blank if your shop is not GST registered. Example: 33ABCDE1234F1Z7."
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={15}
            {...bind("gstin", "address")}
            onChangeText={(text) => set("gstin")(text.toUpperCase())}
          />,
        )}
        {place(
          "address",
          <TextField
            label="Address"
            required
            multiline
            maxLength={ADDRESS_MAX}
            hint={addressLength >= ADDRESS_COUNTER_FROM ? `${addressLength} / ${ADDRESS_MAX}` : undefined}
            autoComplete="street-address"
            {...bind("address")}
          />,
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
            onChange={set("state_code")}
            onChosen={() => inputs.current.username?.focus?.()}
          />,
        )}
        {place(
          "username",
          <TextField
            label="Username"
            required
            hint="You will type this to log in. 3 to 32 letters, numbers, dots, dashes or underscores."
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username-new"
            maxLength={64}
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
          <PasswordField
            label="Confirm password"
            required
            autoComplete="new-password"
            {...bind("confirm")}
            returnKeyType="go"
            onSubmitEditing={() => void send()}
          />,
        )}

        {formError ? <Callout tone="error">{formError}</Callout> : null}
        <Button label="Send request" pendingLabel="Sending request…" pending={pending} onPress={() => void send()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
