import { AuthForm } from "@/components/auth-form";
import { FunnelPageView } from "@/components/funnel-page-view";

export default function SignupPage() {
  return (
    <>
      <FunnelPageView event="signup_view" />
      <AuthForm mode="signup" />
    </>
  );
}
