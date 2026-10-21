// The contract merge request, for the contract team: the step's last piece of evidence. It carries the team's sad.md,
// data-model.md and contracts/, as pushed on feat/<slug>, into product-specs; the other teams' leads then sign it off.
// While the contract is only in the person's clone, the card pushes it first, as Share it does on Home.

import { useState } from "preact/hooks";
import { api, type FeatureDetail } from "./api.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { useApp } from "./ui.tsx";

export function ContractCard({ detail, step }: { detail: FeatureDetail; step: string }) {
  const { me, session, project, savesEnabled, savesWhy } = useApp();
  const st = detail.state.steps.find((s) => s.id === step);
  const slug = detail.state.slug;
  const pending = usePending(slug, "contract");
  const { run, busy, problem } = useAction();
  const [pushing, setPushing] = useState(false);
  const [pushed, setPushed] = useState<{ ok: boolean; text: string } | null>(null);
  const contract = project.teams.find((t) => t.id === detail.state.contractTeam);
  if (!st?.awaitsContract || !contract || !me.roles.includes("dev") || me.team !== contract.id) return null;
  // The contract is only in this clone until it is pushed; the merge request carries what the remote has.
  const local = st.source === "local-clone" && !pushed?.ok;
  /** Pushes the branch; then, unless only the push was asked for, opens the merge request from what the remote now has. */
  const push = async (open: boolean) => {
    setPushing(true);
    const r = await api.push(session.demo ? me.user : undefined, slug);
    setPushed(r);
    setPushing(false);
    if (r.ok && open) await run("contract", { slug });
  };
  const why = !savesEnabled ? (savesWhy ?? "This checkout has no remote to save to.") : undefined;
  return (
    <div class="card" id="contract-mr">
      <span class="k">The contract merge request</span>
      <p>
        The contract is written. Its merge request to product-specs completes {step}: it carries <code>sad.md</code>, <code>data-model.md</code> and <code>contracts/</code> of {contract.name}'s <code>feat/{slug}</code> into the feature's folder, where the other teams read them. Their leads sign {step} off once it merges.
      </p>
      {pending.length ? (
        <PendingList saves={pending} />
      ) : local ? (
        <>
          <div class="row" id="contract-push">
            <button type="button" class="btn pri" id="contract-push-open" disabled={!!why || pushing || busy} onClick={() => void push(true)}>
              {pushing ? "Pushing…" : busy ? "Opening…" : "Push and open the contract merge request"}
            </button>
            <button type="button" class="btn sm" id="contract-push-only" disabled={!!why || pushing || busy} title="Share the branch with your team without proposing the contract yet" onClick={() => void push(false)}>
              Push only
            </button>
          </div>
          <span class="reason">{why ?? `Your commits are only in your clone of ${contract.repo}. This pushes feat/${slug} from your clone, with your git access and never with force, then opens the merge request from what the remote has. If the push fails, nothing is opened.`}</span>
        </>
      ) : (
        <div class="row">
          <button type="button" class="btn pri" id="contract-open" disabled={!!why || busy} onClick={() => void run("contract", { slug })}>
            {busy ? "Opening…" : "Open the contract merge request"}
          </button>
          {why && <span class="reason">{why}</span>}
        </div>
      )}
      {pushed && !pushed.ok && <p class="bad-text" role="status">{pushed.text}</p>}
      {pushed?.ok && !pending.length && !busy && <p class="donenote" role="status">{pushed.text}</p>}
      {st.unpublished && !local && !pushed && <p class="muted">Pushed: the {contract.name} pipeline publishes it in a minute or two. The merge request does not wait for it.</p>}
      {problem}
    </div>
  );
}
