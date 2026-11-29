import {
  buildSessionQuotaBannerDismissKey,
  buildSessionQuotaBannerState,
} from "@/v4/sessionQuotaBannerState.js";

export function runQuotaParityStateAssertions(): string[] {
  const assertions: string[] = [];
  const providerLimited = buildSessionQuotaBannerState({
    modelId: "glm-5.2",
    serverProviderLimitedBusinessCode: "1308",
    serverProviderLimitedMessage: "[1308][余额不足][request-id]",
  });
  assertState(
    providerLimited.kind === "provider-limited" &&
      providerLimited.providerLimitedMessage === "余额不足",
    "quota:provider-limited-message",
    assertions,
  );
  assertState(
    buildSessionQuotaBannerDismissKey(providerLimited, "error-a") !==
      buildSessionQuotaBannerDismissKey(providerLimited, "error-b"),
    "quota:dismiss-key-instance",
    assertions,
  );
  return assertions;
}

function assertState(condition: boolean, label: string, assertions: string[]): void {
  if (!condition) {
    throw new Error(`conversation telemetry parity state assertion failed: ${label}`);
  }
  assertions.push(label);
}

export { runRequestVerificationParityAssertions } from "@/request-security-edition/parity.js";
