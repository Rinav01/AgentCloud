import { describe, expect, it } from "vitest";
import {
  canSecretsHelp,
  isDatabaseFailure,
  missingModuleName,
} from "@/lib/deployment/failureKind";

const STRIPE = "Container exited: ModuleNotFoundError: No module named 'stripe'";

describe("isDatabaseFailure", () => {
  it("is true for an explicit database failure even without a detected database", () => {
    expect(
      isDatabaseFailure({ failureClass: "INFRA_DB_UNREACHABLE", error: "", hasDetectedDatabase: false })
    ).toBe(true);
    expect(
      isDatabaseFailure({ failureClass: null, error: "Error: P1001 can't reach server", hasDetectedDatabase: false })
    ).toBe(true);
  });

  it("is false for a missing package, even when the repository uses a database", () => {
    expect(
      isDatabaseFailure({ failureClass: "APP_RUNTIME_ERROR", error: STRIPE, hasDetectedDatabase: true })
    ).toBe(false);
    expect(
      isDatabaseFailure({ failureClass: null, error: "Error: Cannot find module 'express'", hasDetectedDatabase: true })
    ).toBe(false);
  });

  it("is false for build failures and missing secrets", () => {
    for (const failureClass of ["BUILD_OOM", "NPM_ENGINE_MISMATCH", "BUILD_OUTPUT_DIR_MISSING", "MISSING_SECRET"]) {
      expect(isDatabaseFailure({ failureClass, error: "", hasDetectedDatabase: true })).toBe(false);
    }
  });

  it("keeps the database guess for unexplained runtime failures", () => {
    expect(
      isDatabaseFailure({ failureClass: "HEALTH_PROBE_FAILED", error: "probe timed out", hasDetectedDatabase: true })
    ).toBe(true);
    expect(
      isDatabaseFailure({ failureClass: "HEALTH_PROBE_FAILED", error: "probe timed out", hasDetectedDatabase: false })
    ).toBe(false);
  });
});

describe("canSecretsHelp", () => {
  it("is false for a missing package or a build failure", () => {
    expect(canSecretsHelp({ failureClass: "APP_RUNTIME_ERROR", error: STRIPE })).toBe(false);
    expect(canSecretsHelp({ failureClass: "DOCKERFILE_ERROR", error: "" })).toBe(false);
  });

  it("is true for missing secrets and unexplained failures", () => {
    expect(canSecretsHelp({ failureClass: "MISSING_SECRET", error: "" })).toBe(true);
    expect(canSecretsHelp({ failureClass: null, error: "exited with code 1" })).toBe(true);
  });
});

describe("missingModuleName", () => {
  it("reads Python and Node package names", () => {
    expect(missingModuleName(STRIPE)).toBe("stripe");
    expect(missingModuleName("No module named 'google.cloud'")).toBe("google");
    expect(missingModuleName("Error: Cannot find module 'lodash/fp'")).toBe("lodash");
    expect(missingModuleName("Error: Cannot find module '@prisma/client/runtime'")).toBe("@prisma/client");
  });

  it("is null for a missing file or an unrelated error", () => {
    expect(missingModuleName("Error: Cannot find module './config'")).toBeNull();
    expect(missingModuleName("Error: Cannot find module '/app/dist/main.js'")).toBeNull();
    expect(missingModuleName("exited with code 1")).toBeNull();
    expect(missingModuleName(null)).toBeNull();
  });
});
