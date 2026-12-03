import { useCallback, useLayoutEffect, useRef } from "react";
import type { IPlatformService } from "@raspberrycode/shared";
import type { InterfaceMode } from "@/lib/interfaceMode.js";
import { reportAppTelemetryEvent } from "@/lib/appTelemetry.js";

type ExitAction = "start" | "skip" | "close";
type Exposure = {
  ended: boolean;
  modeVisited: boolean;
  preferencesVisited: boolean;
};

/** 业务选择仍由引导组件持有；这里只记录本次真实展示范围和上报去重。 */
export function useOnboardingTelemetry({
  platform,
  visible,
  step,
  mode,
  memory,
  globalMemory,
  suggestions,
  migration,
}: {
  platform: Pick<IPlatformService, "reportTelemetryEvent">;
  visible: boolean;
  step: 0 | 1 | 2;
  mode: InterfaceMode | null;
  memory: boolean;
  globalMemory: boolean;
  suggestions: boolean;
  migration: boolean;
}) {
  const exposure = useRef<Exposure | null>(null);
  useLayoutEffect(() => {
    if (!visible) {
      exposure.current = null;
      return;
    }
    if (!exposure.current) {
      exposure.current = {
        ended: false,
        modeVisited: false,
        preferencesVisited: false,
      };
      void reportAppTelemetryEvent(
        platform,
        {
          elementName: "onboarding_expose",
          eventRegion: "app.onboarding",
          eventType: "expose",
          eventText: "",
          eventExtraDetail: {},
        },
        "onboardingTelemetry",
      );
    }
    const current = exposure.current;
    // 返回模式页后旧偏好不再代表用户当前看到的选项；重新进入偏好页前按未访问处理。
    // 不能只在偏好值变化时重置：用户改完偏好再返回时，值已在偏好页更新过。
    if (step === 0) {
      current.preferencesVisited = false;
      current.modeVisited = true;
    } else {
      current.preferencesVisited = true;
    }
    // 不在 cleanup 重置：StrictMode 的 effect 重放不是一次新的产品曝光。
  }, [visible, step, platform]);

  return useCallback(
    (action: ExitAction, eventText: string) => {
      const current = exposure.current;
      const detail = {
        ui_mode: current?.modeVisited && mode ? (mode === "office" ? "work" : "code") : "null",
        proactive_task_recommendations_enabled:
          current?.preferencesVisited && mode === "office" ? String(suggestions) : "null",
        workspace_memory_enabled: current?.preferencesVisited ? String(memory) : "null",
        global_memory_enabled: current?.preferencesVisited ? String(globalMemory) : "null",
        claude_code_history_migration_selected: current?.preferencesVisited
          ? String(migration)
          : "null",
        exit_action: action,
        exit_step: String(step + 1),
      };
      // 点击时冻结文案与答案；仅保存成功后调用，不读被 skip 改写的 settings/record。
      return () => {
        if (!current || current.ended || exposure.current !== current) return;
        current.ended = true;
        void reportAppTelemetryEvent(
          platform,
          {
            elementName: "onboarding_end",
            eventRegion: "app.onboarding",
            eventType: "ck",
            eventText,
            eventExtraDetail: detail,
          },
          "onboardingTelemetry",
        );
      };
    },
    [platform, mode, memory, globalMemory, suggestions, migration, step],
  );
}
