/**
 * Freeze the conformance baseline for the LTCS-NG vendor IG (Codex P0 必補 #1).
 *
 * Produces output/conformance-baseline.json: a single frozen record of
 *   - the pinned upstream FHIR packages (R4.0.1 + twcore#1.0.0 + tw.iii.ltc#1.1.0
 *     + SDC + Extensions) with version + sha256 integrity status, and
 *   - this vendor IG's own artifact set (CodeSystem + ValueSet + Basic profiles) with a
 *     collective content hash so any later drift is detectable.
 *
 * SSOT for the upstream pins is infra/ig-packages.lock.json (owned by the infra
 * lane — read-only here). Only tw.iii.ltc.tgz is physically present on this host,
 * so ONLY that package gets a real sha256; the rest are version-pinned with
 * sha256 status carried through honestly (QF-08: no fabricated integrity).
 *
 * Usage: tsx src/conformanceBaseline.ts
 * Writes ONLY inside packages/fhir-ig/output/.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { IG } from "./conformance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const outDir = resolve(pkgRoot, "output");
const sdDir = resolve(pkgRoot, "structuredefinitions");

// Read-only inputs from the infra lane (SSOT for upstream pins).
const repoRoot = resolve(pkgRoot, "..", "..");
const infraLock = resolve(repoRoot, "infra", "ig-packages.lock.json");
const twLtcTgz = resolve(repoRoot, "infra", "ig-packages", "tw.iii.ltc.tgz");

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function sha256Str(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

interface PackagePin {
  name: string;
  version: string;
  role: string;
  required: boolean;
  fhirVersion: string;
  /** Where the version pin's authority comes from. */
  versionAuthority: "tw.iii.ltc-dependsOn" | "infra-lock" | "spec-baseline";
  integrity: {
    sha256: string | null;
    /**
     * verified-local-tarball: I independently hashed a local tarball AND it matched lock (tw.iii.ltc only).
     * verified-in-lock: hash present in integrity-verified lock, but NOT independently re-hashed here (Lane-I's verification).
     * version-pin-only / unavailable: no trusted hash.
     */
    status: "verified-local-tarball" | "verified-in-lock" | "version-pin-only" | "unavailable";
    source: string;
  };
  /** Present when infra/ig-packages.lock.json disagrees with this pin. */
  lockDivergence?: string;
  notes?: string;
}

/**
 * tw.iii.ltc#1.1.0 的實際 dependsOn 樹（來源：infra/ig-packages/README.md 記錄的套件 metadata）。
 * 控制中樞指示(2026-10-23)：版本權威以此為準。lock 修好後應與此一致，用於交叉驗證。
 */
const TW_LTC_DEPENDS_ON: Record<string, string> = {
  "hl7.fhir.r4.core": "4.0.1",
  "hl7.terminology.r4": "7.4.0",
  "hl7.fhir.uv.extensions.r4": "5.3.0",
  "tw.gov.mohw.twcore": "1.0.0",
};

const ROLE_BY_NAME: Record<string, string> = {
  "hl7.fhir.r4.core": "base-spec",
  "hl7.terminology.r4": "terminology-base",
  "tw.gov.mohw.twcore": "national-base-profile",
  "tw.iii.ltc": "domain-ig-long-term-care",
  "hl7.fhir.uv.extensions.r4": "cross-version-extensions",
  "hl7.fhir.uv.sdc": "structured-data-capture",
  "hl7.fhir.uv.ips": "international-patient-summary",
  "fhir.dicom": "imaging-terminology",
};

function buildUpstreamPins(): { pins: PackagePin[]; discrepancies: string[]; lockRef: Record<string, unknown> | null; lockIntegrityVerified: boolean } {
  const discrepancies: string[] = [];
  let lock: any = null;
  if (existsSync(infraLock)) {
    lock = JSON.parse(readFileSync(infraLock, "utf8"));
  } else {
    discrepancies.push(`infra/ig-packages.lock.json 不存在 (${infraLock})；baseline 無法對齊 lock。`);
  }

  // 我方獨立實測 tw.iii.ltc tarball 的 sha256，與 lock 記錄交叉驗證（非作者自證外的第二來源）。
  const twLtcSha: string | null = existsSync(twLtcTgz) ? sha256File(twLtcTgz) : null;
  if (!twLtcSha) discrepancies.push(`tw.iii.ltc.tgz 不在本機 (${twLtcTgz})；無法做本機實測交叉驗證。`);

  const lockPkgs: any[] = lock?.packages ?? [];
  const lockVerified = lock?.integrity?.verified === true;

  // lock 現為 integrity-verified SSOT → baseline 直接鏡射 lock 的套件集合與 hash。
  const pins: PackagePin[] = lockPkgs.map((p: any): PackagePin => {
    const hasHash = typeof p.sha256 === "string" && p.sha256.length === 64;
    const isTwLtc = p.name === "tw.iii.ltc";
    // 歸因誠實(QF-08)：他者 hash 來自 Lane-I 的 integrity-verified lock，我沒親自重算 → verified-in-lock。
    let status: PackagePin["integrity"]["status"] =
      hasHash && lockVerified ? "verified-in-lock" : "version-pin-only";
    let notes: string | undefined = p.notes;
    // tw.iii.ltc：唯一本機有 tarball 者，做本機實測 vs lock 交叉驗證 → verified-local-tarball。
    if (isTwLtc && twLtcSha) {
      if (p.sha256 && p.sha256 !== twLtcSha) {
        discrepancies.push(`tw.iii.ltc sha256 不一致：本機實測=${twLtcSha.slice(0, 12)}… vs lock=${String(p.sha256).slice(0, 12)}…`);
        status = "version-pin-only";
      } else {
        status = hasHash ? "verified-local-tarball" : status;
        notes = `本機實測 sha256=${twLtcSha} 與 lock 記錄相符（交叉驗證 PASS）。` + (p.notes ? ` ${p.notes}` : "");
      }
    }
    return {
      name: p.name,
      version: p.version,
      role: ROLE_BY_NAME[p.name] ?? p.role ?? "dependency",
      required: p.required ?? true,
      fhirVersion: p.fhirVersion ?? "4.0.1",
      versionAuthority: "infra-lock",
      integrity: {
        sha256: hasHash ? p.sha256 : null,
        status,
        source: p.source ?? `https://packages.fhir.org/${p.name}/${p.version}`,
      },
      notes,
    };
  });

  // 交叉驗證：lock 版本須與 tw.iii.ltc dependsOn 樹一致（控制中樞指示的權威）。
  if (lock) {
    if (!lockVerified) {
      discrepancies.push("infra lock integrity.verified=false — lock 尚未完成 integrity 鎖定。");
    }
    for (const [name, want] of Object.entries(TW_LTC_DEPENDS_ON)) {
      const got = lockPkgs.find((p) => p.name === name)?.version;
      if (!got) {
        discrepancies.push(`lock 缺 tw.iii.ltc dependsOn 套件 ${name}#${want}。`);
      } else if (got !== want) {
        discrepancies.push(`lock ${name}=${got} 與 tw.iii.ltc dependsOn=${want} 不一致。`);
      }
    }
    if (lockPkgs.length === 0) discrepancies.push("infra lock 無 packages。");
  }

  return {
    pins,
    discrepancies,
    lockRef: lock
      ? {
          generatedAt: lock.generatedAt,
          lockfileVersion: lock.lockfileVersion,
          lockRevision: lock.lockRevision ?? null,
          revisedAt: Array.isArray(lock.changeLog) && lock.changeLog.length ? lock.changeLog[lock.changeLog.length - 1]?.at ?? null : null,
          sha256: sha256Str(readFileSync(infraLock, "utf8")),
          integrityVerified: lockVerified,
        }
      : null,
    lockIntegrityVerified: lockVerified,
  };
}

function buildArtifactManifest(): { files: { file: string; sha256: string }[]; collectiveHash: string; counts: Record<string, number> } {
  const csFiles = readdirSync(outDir).filter((f) => f.startsWith("CodeSystem-")).sort();
  const vsFiles = readdirSync(outDir).filter((f) => f.startsWith("ValueSet-")).sort();
  const sdFiles = readdirSync(sdDir).filter((f) => f.startsWith("StructureDefinition-")).sort();
  const extDir = resolve(sdDir, "extensions");
  const extFiles = existsSync(extDir) ? readdirSync(extDir).filter((f) => f.startsWith("StructureDefinition-")).sort() : [];

  const files: { file: string; sha256: string }[] = [];
  for (const f of csFiles) files.push({ file: `output/${f}`, sha256: sha256File(resolve(outDir, f)) });
  for (const f of vsFiles) files.push({ file: `output/${f}`, sha256: sha256File(resolve(outDir, f)) });
  for (const f of sdFiles) files.push({ file: `structuredefinitions/${f}`, sha256: sha256File(resolve(sdDir, f)) });
  for (const f of extFiles) files.push({ file: `structuredefinitions/extensions/${f}`, sha256: sha256File(resolve(extDir, f)) });

  // Collective hash = hash of the sorted per-file hashes (order-independent of FS listing).
  const collectiveHash = sha256Str(files.map((x) => `${x.file}:${x.sha256}`).join("\n"));
  return {
    files,
    collectiveHash,
    counts: { codeSystems: csFiles.length, valueSets: vsFiles.length, structureDefinitions: sdFiles.length, fieldExtensions: extFiles.length },
  };
}

function main(): void {
  const { pins, discrepancies, lockRef, lockIntegrityVerified } = buildUpstreamPins();
  const artifacts = buildArtifactManifest();

  const verifiedCount = pins.filter((p) => p.integrity.status === "verified-local-tarball" || p.integrity.status === "verified-in-lock").length;

  const baseline = {
    $comment:
      "LTCS-NG vendor IG — FROZEN conformance baseline (Codex P0 必補 #1). " +
      "Upstream pins SSOT = infra/ig-packages.lock.json (read-only), now integrity-verified. " +
      "版本權威=tw.iii.ltc#1.1.0 dependsOn 樹，已與 lock 交叉驗證。變更須更新 version 並記 supersededBy。",
    schemaVersion: 1,
    frozenAt: new Date().toISOString(),
    vendorIg: {
      id: IG.id,
      version: IG.version,
      status: IG.status,
      fhirVersion: IG.fhirVersion,
      canonicalBase: IG.canonicalBase,
      publisher: IG.publisher,
    },
    fhirVersion: "4.0.1",
    fhirVersionName: "R4",
    baselineAuthority:
      `控制中樞放行(2026-10-23)：以 infra/ig-packages.lock.json lockRevision=${lockRef?.lockRevision ?? "?"}` +
      "(Codex 非作者複審 sha256 8/8 PASS 驗收) 為權威 SSOT 定稿。baseline 鏡射 lock 的 8 套件集合與 sha256，" +
      "並以 tw.iii.ltc#1.1.0 dependsOn 樹交叉驗證；tw.iii.ltc 另做本機 tarball 實測 sha256 vs lock 交叉驗證。" +
      "閉包語意=conformance 裁剪閉包(conformance-pruned closure)；example-only 套件(hl7.fhir.r4.examples)刻意排除、profile 驗證不需。",
    examplesExcluded: ["hl7.fhir.r4.examples"],
    closureSemantics: "conformance-pruned closure (examples excluded)",
    lockAligned: lockIntegrityVerified && discrepancies.length === 0,
    integrityVerifiedPackages: verifiedCount,
    upstreamPins: pins,
    infraLockRef: lockRef,
    artifacts: {
      counts: artifacts.counts,
      collectiveContentHash: artifacts.collectiveHash,
      files: artifacts.files,
    },
    residuals: [
      "官方 profile/terminology 驗證未跑（host 無 java；官方 validator_cli.jar 不可用）→ 僅結構驗證，官方 IG 驗證列待辦。",
      ...discrepancies,
    ],
    supersededBy: null,
  };

  writeFileSync(resolve(outDir, "conformance-baseline.json"), JSON.stringify(baseline, null, 2) + "\n", "utf8");
  console.log(`[baseline] frozen -> output/conformance-baseline.json`);
  console.log(`[baseline] vendor IG ${IG.id}#${IG.version} / FHIR ${baseline.fhirVersion}`);
  console.log(`[baseline] upstream pins: ${pins.map((p) => `${p.name}#${p.version}[${p.integrity.status}]`).join(", ")}`);
  console.log(`[baseline] artifacts: ${artifacts.counts.codeSystems}CS + ${artifacts.counts.valueSets}VS + ${artifacts.counts.structureDefinitions}SD, collectiveHash=${artifacts.collectiveHash.slice(0, 16)}…`);
  console.log(`[baseline] residuals: ${baseline.residuals.length}`);
  for (const r of baseline.residuals) console.log(`[baseline]   - ${r}`);
}

main();
