import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { CommandOptions } from "./runtime.mts";

type Row = { status: string; verdict: { design: string; implementation: string; visual: string; verified: boolean } };

// Проверяет, что правку кнопки Vue ловит сверка с принятой ревизией, даже когда
// текущие HTML и Vue совпали. Принятие, выбор обновляемых состояний и возврат
// идут через design:accept. Исходники копии возвращаются в любом исходе.
export async function smokeDesignReference(
  workspace: string,
  front: (args: string[], step: string) => Promise<string>,
  node: (args: string[], options?: CommandOptions) => Promise<string>,
  log: (step: string) => string,
) {
  const site = join(workspace, "dist/design/web");
  const component = join(workspace, "packages/components/src/components/Button.vue");
  const tokens = join(workspace, "packages/components/src/design-tokens.json");
  const profile = join(workspace, "applications/web/design/frames/CharacterProfileScreen.frames.ts");
  const sources = [component, tokens, profile].map(file => [file, readFileSync(file, "utf8")] as const);
  const restore = () => sources.forEach(([file, text]) => writeFileSync(file, text));
  function edit(file: string, change: (text: string) => string) {
    const before = readFileSync(file, "utf8");
    const after = change(before);
    assert.notEqual(after, before, `правка не применилась: ${basename(file)}`);
    writeFileSync(file, after);
  }
  async function publish(step: string) {
    await front(["design:export", "--app", "web"], `reference-${step}`);
    return JSON.parse(readFileSync(join(site, "revisions.json"), "utf8")).latest as string;
  }
  async function review(previous?: string, expected?: number, selection = ["--frame", "components/button/primary"]) {
    const output = await node([
      "packages/design-catalog/src/cli/review.mts", "--app", "web", "--strict",
      ...selection, "--device", "mobile",
      ...(previous ? ["--intent", "repair", "--previous", previous] : []),
    ], { cwd: workspace, expected });
    const { report, data } = JSON.parse(output) as { report: string; data: string };
    const { rows } = JSON.parse(readFileSync(data, "utf8")) as { rows: Row[] };
    assert.equal(rows.length, 1);
    const { status, verdict: { design, implementation, visual, verified } } = rows[0]!;
    return { report: basename(report), status, design, implementation, visual, verified };
  }

  const design = join(workspace, "applications/web/design");
  const journal = join(design, "accepted.json");
  assert.ok(!existsSync(journal), "потомок не должен получать принятые макеты шаблона");
  const button = "components/button/primary";
  const field = "components/text-field/with-error";
  const signature = ["--owner", "Проверка шаблона", "--reason", "Изолированная копия"];
  function accept(args: string[], expected = 0) {
    return node(["packages/design-catalog/src/cli/accept.mts", ...args, "--app", "web"], { cwd: workspace, expected });
  }
  let impact = "";
  async function check(expected: number) {
    const { runs } = JSON.parse(await accept(["check"], expected)) as { runs: { revision: string; data: string }[] };
    impact = basename(runs[0]!.data, ".json");
    return Object.fromEntries(runs.flatMap(({ revision, data }) =>
      (JSON.parse(readFileSync(data, "utf8")) as { rows: (Row & { entry: { id: string } })[] }).rows
        .map(row => [row.entry.id, { base: revision, status: row.status }])));
  }

  const base = await publish("base");
  const archive = join(site, "rev", base);
  const digest = () => {
    const hash = createHash("sha256");
    for (const file of readdirSync(archive, { recursive: true, encoding: "utf8" }).sort()) {
      const path = join(archive, file);
      if (statSync(path).isFile()) hash.update(file + "\n").update(readFileSync(path));
    }
    return hash.digest("hex");
  };
  const accepted = digest();
  const reports: Record<string, Awaited<ReturnType<typeof review>>> = {};
  const passed = (revision: string) => ({ base: revision, status: "Совпадает" });
  const changed = { base, status: "Эталон изменён" };
  try {
    const first = JSON.parse(await node([
      "packages/design-catalog/src/cli/review.mts", "--app", "web", "--strict",
      "--frame", button, "--frame", field, "--device", "mobile",
    ], { cwd: workspace })) as { data: string; awaiting: number };
    assert.equal(first.awaiting, 2);
    await accept(["--report", basename(first.data, ".json"), "--all", ...signature]);
    // Дальше принятая ревизия берётся только из Git, как в чистом клоне.
    rmSync(archive, { recursive: true });
    rmSync(join(workspace, "dist/design-replay/web"), { recursive: true });
    assert.deepEqual(await check(0), { [button]: passed(base), [field]: passed(base) });
    assert.equal(digest(), accepted, "архив из Git отличается от принятой ревизии");

    edit(component, text => text.replace("border-radius: $radius-medium;", "border-radius: 17px;"));
    // Новый заголовок даёт текущей ревизии свой архив шагов, отдельный от базы.
    edit(profile, text => text.replace('title: "Заменить занятое имя', 'title: "Проверка · Заменить занятое имя'));
    await publish("vue-only");
    reports.vueOnly = await review(base, 1);
    assert.partialDeepStrictEqual(reports.vueOnly, { status: "На ревью", design: "unchanged", implementation: "changed", visual: "different" });
    assert.equal((await review(undefined, 1)).visual, "different");
    assert.deepEqual(await check(1), { [button]: { base, status: "На ревью" }, [field]: passed(base) });

    // Архив пропал и из dist, и из Git. Текущие файлы его не заменяют.
    const missing = join(workspace, "dist/missing");
    const stored = join(design, "accepted");
    cpSync(stored, missing, { recursive: true });
    rmSync(stored, { recursive: true });
    renameSync(archive, archive + ".missing");
    try {
      assert.equal((await review(base, 1)).status, "Нет прошлой версии");
      await assert.rejects(publish("no-archive"));
      assert.match(readFileSync(log("reference-no-archive"), "utf8"), /Нет архива принятой ревизии/u);
    } finally {
      renameSync(archive + ".missing", archive);
      cpSync(missing, stored, { recursive: true });
    }
    const styles = join(archive, "design-system/tokens.css");
    const original = readFileSync(styles);
    writeFileSync(styles, Buffer.concat([original, Buffer.from(".button { border-radius: 17px; }")]));
    try { await assert.rejects(review(base), /Содержимое ревизии изменено[^\n]*\n\s*design-system\/tokens\.css/u); }
    finally { writeFileSync(styles, original); }

    const { replay } = JSON.parse(readFileSync(join(archive, "__design_snapshot.json"), "utf8")) as { replay: string };
    const steps = join(workspace, "dist/design-replay/web", replay + ".json");
    renameSync(steps, steps + ".missing");
    rmSync(stored, { recursive: true });
    try {
      await assert.rejects(
        review(base, undefined, ["--frame", "screens/character-profile/view", "--scenario", "rename-corrected"]),
        /Для базовой ревизии не сохранён архив сценариев/u,
      );
    } finally {
      renameSync(steps + ".missing", steps);
      cpSync(missing, stored, { recursive: true });
    }

    restore();
    edit(tokens, text => {
      const source = JSON.parse(text);
      source.radius.medium.$value.value *= 2;
      return JSON.stringify(source, null, 2);
    });
    const updated = await publish("token");
    // Токен двигает обе стороны. Текущая пара совпадает, а принятая база — нет.
    assert.equal((await review(undefined, 0)).visual, "match");
    reports.sharedToken = await review(base, 1);
    assert.partialDeepStrictEqual(reports.sharedToken, { status: "Эталон изменён", design: "changed", visual: "different" });
    reports.updatedReference = await review(updated, 0);
    assert.equal(reports.updatedReference.verified, true);

    // Отчёт показывает оба затронутых макета. Новую версию принимаем для одного.
    assert.deepEqual(await check(1), { [button]: changed, [field]: changed });
    await accept(["--report", impact, "--frame", button, ...signature]);
    assert.deepEqual(await check(1), { [button]: passed(updated), [field]: changed });
    await accept(["restore", "--frame", button, ...signature]);

    restore();
    assert.equal(await publish("repaired"), base);
    reports.repaired = await review(base, 0);
    assert.partialDeepStrictEqual(reports.repaired, { status: "Совпадает", verified: true });
    assert.deepEqual(await check(0), { [button]: passed(base), [field]: passed(base) });
    assert.equal(digest(), accepted, "принятая ревизия изменилась");
    assert.deepEqual(
      (JSON.parse(readFileSync(journal, "utf8")) as { revision: string }[]).map(entry => entry.revision),
      [base, updated, base],
    );
    return { base, reports };
  } finally {
    restore();
    rmSync(journal, { force: true });
    rmSync(join(design, "accepted"), { recursive: true, force: true });
  }
}
