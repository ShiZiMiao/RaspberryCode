import { describe, expect, it } from "vitest";
import {
  createOfficialCommandEndpoint,
  OFFICIAL_COMMAND_ROUTES,
  withOfficialCommandEnv,
  type CliOfficialCommandEndpointContract,
} from "../../src/official-command-endpoint/index.js";
import { cliOfficialCommandEndpointModule } from "../../src/official-command-endpoint/module.js";

describe("cli-official-command-endpoint contract", () => {
  it("declares its module manifest", () => {
    expect(cliOfficialCommandEndpointModule.id).toBe("cli-official-command-endpoint");
  });

  it("is implemented by the public entrypoint", () => {
    const contract: CliOfficialCommandEndpointContract = {
      createOfficialCommandEndpoint,
      withOfficialCommandEnv,
    };
    expect(typeof contract.createOfficialCommandEndpoint).toBe("function");
  });

  it("lends identity to no path while no official command plugin is installed", () => {
    expect(OFFICIAL_COMMAND_ROUTES).toEqual([]);
  });
});
