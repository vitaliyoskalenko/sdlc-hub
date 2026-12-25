// The contract merge request, for the contract team: it carries the team's sad.md, data-model.md and contracts/, as
// pushed on feat/<slug>, into product-specs, where the other teams read them. First it completes the contract step;
// later, when the team changes those files (an open question settled in sad.md), it is opened again so product-specs
// keeps up. While the work is only in the person's clone, the card pushes it first, as Share it does on Home.

import { useEffect, useState } from "preact/hooks";
import { api, type FeatureDetail } from "./api.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { Info, listOf, useApp } from "./ui.tsx";

export function ContractCard({ detail, step }: { detail: FeatureDetail; step: string }) {
  const { me, session, project, savesEnabled, savesWhy, version } = useApp();
  const st = detail.state.steps.find((s) => s.id === step);
  const slug = detail.state.slug;
  const pending = usePending(slug, "contract");
  const { run, busy, problem } = useAction();
  const [pushing, setPushing] = useState(false);
  const [pushed, setPushed] = useState<{ ok: boolean; text: string } | null>(null);
  const [drift, setDrift] = useState<{ files: string[]; ahead: number } | null>(null);
  const contract = project.teams.find((t) => t.id === detail.state.contractTeam);
  const mine = !!contract && me.roles.includes("dev") && me.team === contract.id && detail.contractStep === step;
  // After the first merge request: whether the team's branch moved on from what product-specs has.
  const published = mine && !!st && !st.awaitsContract && ["signoff", "done", "returned"].includes(st.status);
  useEffect(() => {
    if (!published) return;
    let live = true;
    void api.contractDrift(session.demo ? me.user : undefined, slug).then((d) => live && setDrift(d));
    return () => {
      live = false;
    };
  }, [published, slug, version, pending.length]);
  if (!mine || !st) return null;
  const again = published && !!drift && (drift.files.length > 0 || drift.ahead > 0);
  if (!st.awaitsContract && !again && !pending.length) return null;
  // The work is only in this clone until it is pushed; the merge request carries what the remote has.
  const local = (st.awaitsContract ? st.source === "local-clone" : (drift?.ahead ?? 0) > 0) && !pushed?.ok;
  const push = async (open: boolean) => {
    setPushing(true);
    const r = await api.push(session.demo ? me.user : undefined, slug);
    setPushed(r);
    setPushing(false);
    if (r.ok && open) await run("contract", { slug });
  };
  const why = !savesEnabled ? (savesWhy ?? "This checkout has no remote to save to.") : undefined;
  const label = again ? "Publish the contract again" : "Open the contract merge request";
  return (
    <div class="card" id="contract-mr" data-contract={again ? "again" : "first"}>
      <span class="k">The contract merge request</span>
      {again ? (
        <p>
          {drift!.files.length ? (
            <>
              The contract on {contract!.name}'s <code>feat/{slug}</code> changed since product-specs got it: {listOf(drift!.files.map((f) => f))}.
            </>
          ) : (
            <>Your clone has {drift!.ahead} commit{drift!.ahead === 1 ? "" : "s"} of <code>feat/{slug}</code> that are not pushed.</>
          )}{" "}
          Publish it again so the other teams and the reviewers read the newest.
        </p>
      ) : (
        <p>
          The contract is written. Its merge request to product-specs completes {step}: it carries <code>sad.md</code>, <code>data-model.md</code> and <code>contracts/</code> of {contract!.name}'s <code>feat/{slug}</code> into the feature's folder, where the other teams read them. Their leads sign {step} off once it merges.
        </p>
      )}
      {pending.length ? (
        <PendingList saves={pending} />
      ) : local ? (
        <>
          <div class="row" id="contract-push">
            <button type="button" class="btn pri" id="contract-push-open" disabled={!!why || pushing || busy} onClick={() => void push(true)}>
              {pushing ? "Pushing…" : busy ? "Opening…" : again ? "Push and publish the contract again" : "Push and open the contract merge request"}
            </button>
            <button type="button" class="btn sm" id="contract-push-only" disabled={!!why || pushing || busy} title="Share the branch with your team without proposing the contract yet" onClick={() => void push(false)}>
              Push only
            </button>
          </div>
          <span class="reason">{why ?? `Your commits are only in your clone: this pushes feat/${slug} first.`} <Info label="What it does">It pushes from your clone of {contract!.repo} with your git access, never with force, then opens the merge request. If the push fails, nothing is opened.</Info></span>
        </>
      ) : (
        <div class="row">
          <button type="button" class="btn pri" id="contract-open" disabled={!!why || busy} onClick={() => void run("contract", { slug })}>
            {busy ? "Opening…" : label}
          </button>
          {why && <span class="reason">{why}</span>}
        </div>
      )}
      {pushed && !pushed.ok && <p class="bad-text" role="status">{pushed.text}</p>}
      {pushed?.ok && !pending.length && !busy && <p class="donenote" role="status">{pushed.text}</p>}
      {st.unpublished && !local && !pushed && <p class="muted">Pushed: the {contract!.name} pipeline publishes it in a minute or two. The merge request does not wait for it.</p>}
      {problem}
    </div>
  );
}
