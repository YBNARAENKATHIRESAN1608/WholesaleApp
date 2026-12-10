import { Redirect } from "expo-router";

// The app opens at "/". Home arrives in plan 03-13 and replaces this file; until then the member
// lands on Account, the only tab there is.
export default function Index() {
  return <Redirect href="/account" />;
}
