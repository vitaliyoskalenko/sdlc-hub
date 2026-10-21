// The contract merge request, for the contract team: the step's last piece of evidence. It carries the team's sad.md,
// data-model.md and contracts/, as pushed on feat/<slug>, into product-specs; the other teams' leads then sign it off.

import type { FeatureDetail } from "./api.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { useApp } from "./ui.tsx";

export function ContractCard({ detail, step }: { detail: FeatureDetail; step: string }) {
  const { me, project, savesEnabled, savesWhy } = useApp();
  const st = detail.state.steps.find((s) => s.id === step);
  const slug = detail.state.slug;
  const pending = usePending(slug, "contract");
  const { run, busy, problem } = useAction();
  const contract = project.teams.find((t) => t.id === detail.state.contractTeam);
  if (!st?.awaitsContract || !contract || !me.roles.includes("dev") || me.team !== contract.id) return null;
  const local = st.source === "local-clone";
  const why = !savesEnabled ? (savesWhy ?? "This checkout has no remote to save to.") : local ? `Push feat/${slug} of ${contract.repo} first: the merge request carries what the remote has, so the others review what they can read.` : undefined;
  return (
    <div class="card" id="contract-mr">
      <span class="k">The contract merge request</span>
      <p>
        The contract is written. Its merge request to product-specs completes {step}: it carries <code>sad.md</code>, <code>data-model.md</code> and <code>contracts/</code> of {contract.name}'s <code>feat/{slug}</code> into the feature's folder, where the other teams read them. Their leads sign {step} off once it merges.
      </p>
      {pending.length ? (
        <PendingList saves={pending} />
      ) : (
        <div class="row">
          <button type="button" class="btn pri" id="contract-open" disabled={!!why || busy} onClick={() => void run("contract", { slug })}>
            Open the contract merge request
          </button>
          {(why || busy) && <span class="reason">{busy ? "Opening…" : why}</span>}
        </div>
      )}
      {problem}
    </div>
  );
}
