import type { IPlatformClientConfigService } from "@raspberrycode/services";
import type { RequestVerificationProof } from "@raspberrycode/shared";
export function useRequestVerificationPrewarm(_visible: boolean): void {}
export async function prepareRequestVerificationClaim(
  _service: IPlatformClientConfigService,
  signal: AbortSignal,
  _onVerifying: () => void,
): Promise<RequestVerificationProof | undefined> {
  signal.throwIfAborted();
  return {};
}
