// Releases: the releases of each team, the features on their way out, and the test servers.

import { ServersPage } from "./servers.tsx";
import { TeamReleases, useReleases } from "./teamrelease.tsx";
import { Info, Link, Pill, StatusPill, teamName, useApp } from "./ui.tsx";
import { hereQuery } from "./where.ts";

const day = (iso: string) => iso.slice(0, 10);

export function Releases() {
  const { project, go } = useApp();
  const servers = hereQuery().get("tab") === "servers";
  const free = (project.servers ?? []).filter((s) => s.hold && !s.held).length;
  return (
    <>
      <h1>Releases</h1>
      <div class="tabs" role="tablist">
        <button type="button" class="tab" role="tab" data-rtab="releases" aria-selected={!servers} onClick={() => go("/releases")}>
          Releases
        </button>
        <button type="button" class="tab" role="tab" data-rtab="servers" aria-selected={servers} onClick={() => go("/releases", { tab: "servers" })}>
          Servers{project.servers?.some((s) => s.hold) ? ` · ${free} free` : ""}
        </button>
      </div>
      {servers ? <ServersPage /> : <Rows />}
    </>
  );
}

function Rows() {
  const { project } = useApp();
  const rows = useReleases();
  if (!rows) return <p class="muted">Loading…</p>;
  return (
    <>
      <TeamReleases info={rows} />
      <h2>
        Features on their way out <Info label="What is here">Every feature from staging on, and a released one until its watch period ends.</Info>
      </h2>
      {!rows.releases.length ? (
        <div class="lockbox">No feature is at staging or in release now.</div>
      ) : (
        <div class="card flush"><div class="scroll">
          <table id="releases">
            <thead>
              <tr>
                <th>Feature</th>
                <th>Step</th>
                <th>Smoke</th>
                <th>Go</th>
                <th>Versions</th>
                <th>Rollout</th>
                <th>Watch</th>
              </tr>
            </thead>
            <tbody>
              {rows.releases.map(({ summary: f, release: r, out }) => {
                const left = r.watchEnds ? Math.ceil((Date.parse(r.watchEnds) - Date.parse(rows.now)) / 86_400_000) : null;
                return (
                  <tr key={f.slug} data-release={f.slug}>
                    <td class="wide">
                      <Link to={`/features/${f.slug}/release`}>{f.title}</Link>
                    </td>
                    <td class="nw">
                      {f.released ? <Pill kind="ok">released</Pill> : <><code>{f.current}</code> <StatusPill status={f.status} /></>}
                    </td>
                    <td class="nw">
                      <Pill kind={r.staging?.smoke === "passed" ? "ok" : r.staging?.smoke === "failed" ? "bad" : "mute"}>{r.staging?.smoke ?? "not run"}</Pill>
                    </td>
                    <td class="nw">{r.go ? <Pill kind={r.go.value === "go" ? "ok" : "bad"}>{r.go.value}</Pill> : <span class="muted">not yet</span>}</td>
                    <td class="rel-ver">{r.versions && Object.keys(r.versions).length ? Object.entries(r.versions).map(([t, v]) => `${teamName(project, t)} ${v}`).join(", ") : <span class="muted">none</span>}</td>
                    <td class="nw">{out && out.live < out.of ? `${out.live} of ${out.of} teams live` : `${r.rollout?.stage ?? 0}%`}</td>
                    <td class="nw">{r.watchEnds ? (left !== null && left <= 0 ? <Pill kind="ok">over</Pill> : `until ${day(r.watchEnds)}`) : <span class="muted" title="The watch period starts when every team is at 100%">not started</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div></div>
      )}
    </>
  );
}
