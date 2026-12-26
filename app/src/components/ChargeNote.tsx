// "Shared by" note under a charge: who will share it, and how we know (PRD tax rules A, B).
import { formatINR, type ChargeAnalysis, type Group } from '@core';

const WHO: Record<Group, string> = {
  food: 'people who had food or soft drinks, by how much they had',
  alcohol: 'people who had alcohol, by how much they had',
  all: 'everyone, by their share of the bill',
};

export default function ChargeNote({ a }: { a: ChargeAnalysis | undefined }) {
  if (!a) return null;
  if (a.how === 'included') return <span className="charge-note small muted">Included in the item prices</span>;
  const check = a.how === 'math' ? <span className="ok-tick" title="The amount matches this group of items"> ✓</span> : null;
  if (a.parts.length > 1) {
    return (
      <span className="charge-note small muted">
        {a.parts.map((p, k) => (
          <span key={k} className="part">{formatINR(p.amount)} {p.label.includes('service charge') ? 'on the service charge' : 'on the items'} → {WHO[p.group]}</span>
        ))}
        {check}
      </span>
    );
  }
  const g = a.parts[0]?.group ?? 'all';
  return <span className="charge-note small muted">Shared by {WHO[g]}{check}</span>;
}
