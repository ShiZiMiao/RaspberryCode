import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
  checkShareRegistrationTokenInHostBundle,
  createBuildTimeConfigDefines,
  resolveBuildTimeConfig,
} from "../build-time-config.mjs";

const dir = await mkdtemp(join(tmpdir(), "raspberrycode-build-time-config-"));
after(() => rm(dir, { recursive: true, force: true }));

async function writeDefaults(name, content) {
  const path = join(dir, name);
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

test("没有私有默认配置也没有环境变量时三项能力都关闭", async () => {
  const config = await resolveBuildTimeConfig({}, { defaultsPath: join(dir, "missing.json") });
  assert.deepEqual(config, {
    armsRumEndpoint: "",
    telemetryReportEndpoint: "",
    shareRegistrationToken: "",
  });
});

test("私有默认配置启用三项能力", async () => {
  const defaultsPath = await writeDefaults("defaults.json", {
    RASPBERRYCODE_ARMS_RUM_ENDPOINT: " https://rum.example.com/x ",
    RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT: "https://report.example.com/event",
    RASPBERRYCODE_SHARE_REGISTRATION_TOKEN: " registration-token ",
  });
  assert.deepEqual(await resolveBuildTimeConfig({}, { defaultsPath }), {
    armsRumEndpoint: "https://rum.example.com/x",
    telemetryReportEndpoint: "https://report.example.com/event",
    shareRegistrationToken: "registration-token",
  });
});

test("环境变量优先于私有默认配置，显式空字符串关闭单项能力", async () => {
  const defaultsPath = await writeDefaults("override.json", {
    RASPBERRYCODE_ARMS_RUM_ENDPOINT: "https://rum.example.com/x",
    RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT: "https://report.example.com/event",
    RASPBERRYCODE_SHARE_REGISTRATION_TOKEN: "defaults-registration-token",
  });
  const config = await resolveBuildTimeConfig(
    {
      RASPBERRYCODE_ARMS_RUM_ENDPOINT: "",
      RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT: "https://other.example.com/event",
      RASPBERRYCODE_SHARE_REGISTRATION_TOKEN: "env-registration-token",
    },
    { defaultsPath },
  );
  assert.deepEqual(config, {
    armsRumEndpoint: "",
    telemetryReportEndpoint: "https://other.example.com/event",
    shareRegistrationToken: "env-registration-token",
  });
});

test("私有默认配置格式错误时直接报错，不静默关闭", async () => {
  const defaultsPath = await writeDefaults("broken.json", "[1]");
  await assert.rejects(resolveBuildTimeConfig({}, { defaultsPath }), /必须是 JSON 对象/);
});

test("define 以 JSON 字面量注入", () => {
  assert.deepEqual(
    createBuildTimeConfigDefines({
      armsRumEndpoint: "https://rum.example.com/x",
      telemetryReportEndpoint: "",
      shareRegistrationToken: "registration-token",
    }),
    {
      __RASPBERRYCODE_ARMS_RUM_ENDPOINT__: '"https://rum.example.com/x"',
      __RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT__: '""',
      __RASPBERRYCODE_SHARE_REGISTRATION_TOKEN__: '"registration-token"',
    },
  );
});

test("host 产物核验：配置缺失、产物缺失、命中三条路径", () => {
  const bundle = 'var t="registration-token";';
  assert.deepEqual(checkShareRegistrationTokenInHostBundle(bundle, ""), {
    ok: false,
    reason: "missing-config",
  });
  assert.deepEqual(checkShareRegistrationTokenInHostBundle(bundle, "   "), {
    ok: false,
    reason: "missing-config",
  });
  assert.deepEqual(checkShareRegistrationTokenInHostBundle(bundle, "other-token"), {
    ok: false,
    reason: "missing-in-bundle",
  });
  assert.deepEqual(checkShareRegistrationTokenInHostBundle(bundle, " registration-token "), {
    ok: true,
    reason: "ok",
  });
});
