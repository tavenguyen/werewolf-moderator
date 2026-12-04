import { Data, Effect } from 'effect';

export type BgmKeyPolicy = 'bgm_lobby' | 'bgm_night';
export type PolicyDeviceMode = 'SINGLE_DEVICE' | 'MULTI_DEVICE';

export class BgmPolicyDeniedError extends Data.TaggedError('BgmPolicyDeniedError')<{
  readonly reason: 'SINGLE_DEVICE_NIGHT_PRIVACY' | 'MASTER_MUTED';
  readonly key: BgmKeyPolicy;
  readonly deviceMode: PolicyDeviceMode;
}> {}

export interface BgmPolicyInput {
  readonly key: BgmKeyPolicy;
  readonly deviceMode: PolicyDeviceMode;
  readonly isMuted: boolean;
}

/**
 * Evaluates whether BGM playback is permitted for the given device mode and mute state.
 * Enforces single-device night privacy before mute checks.
 */
export function evaluateBgmPolicyEffect(
  input: BgmPolicyInput
): Effect.Effect<{ readonly allowed: true }, BgmPolicyDeniedError> {
  if (input.key === 'bgm_night' && input.deviceMode === 'SINGLE_DEVICE') {
    return Effect.fail(
      new BgmPolicyDeniedError({
        reason: 'SINGLE_DEVICE_NIGHT_PRIVACY',
        key: input.key,
        deviceMode: input.deviceMode,
      })
    );
  }

  if (input.isMuted) {
    return Effect.fail(
      new BgmPolicyDeniedError({
        reason: 'MASTER_MUTED',
        key: input.key,
        deviceMode: input.deviceMode,
      })
    );
  }

  return Effect.succeed({ allowed: true as const });
}

/**
 * Determines BGM cleanup actions when switching between single-device and multi-device modes.
 */
export function resolveBgmOnDeviceModeChange(
  currentBgmKey: BgmKeyPolicy | null,
  pendingBgmKey: BgmKeyPolicy | null,
  nextMode: PolicyDeviceMode
): { readonly stopActiveBgm: boolean; readonly clearPendingBgm: boolean } {
  if (nextMode !== 'SINGLE_DEVICE') {
    return { stopActiveBgm: false, clearPendingBgm: false };
  }

  return {
    stopActiveBgm: currentBgmKey === 'bgm_night',
    clearPendingBgm: pendingBgmKey === 'bgm_night',
  };
}
