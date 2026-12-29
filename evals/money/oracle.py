"""Second, independent calculator for FairSplit shares.

Written from the PRD rules (T1-T7, rounding, unclaimed items), not from core/. It uses exact fractions,
not paise with rounding, and shares no code with the app. It also generates random bills whose taxes are
computed the way a restaurant's billing software would, so the true group of every charge is known.

    python3 evals/money/oracle.py [N] [seed]   -> writes evals/money/cases.json

core/test/oracle.test.ts then runs the app's split on every case and checks it against these answers.
"""
import json
import random
import sys
from fractions import Fraction as F

UNCLAIMED = "__unclaimed"


def rupees(x):
    return int(round(x))


def half_up(x):
    """Round a Fraction of paise to whole paise, halves away from zero (billing software style)."""
    sign = -1 if x < 0 else 1
    x = abs(x)
    return sign * int(x + F(1, 2))


# ---------------------------------------------------------------- random bills

FOOD = ["PANEER TIKKA", "CHKN 65", "VEG MANCHOW", "BTR GRLC NAAN", "DAL MAKHANI", "FRIES", "NACHOS",
        "MASALA PAPAD", "FISH N CHIPS", "BIRYANI", "FRESH LIME SODA", "COKE", "MINERAL WATER", "PIZZA"]
DRINK = ["KF ULTRA 650", "LIIT", "BACARDI", "COSMOPOLITAN", "BLACK DOG 12", "PITCHER LAGER", "SANGRIA", "OLD MONK"]


def make_bill(rng, idx):
    n_items = rng.randint(1, 12)
    n_people = rng.choice([1, 2, 2, 3, 3, 4, 4, 5, 6, 8, 12, 20])
    inclusive = rng.random() < 0.12
    items = []
    for k in range(n_items):
        alcohol = rng.random() < 0.35
        qty = rng.choice([1, 1, 1, 2, 3])
        rate = rng.randint(4, 120) * 10 * 100 if rng.random() < 0.85 else rng.randint(4000, 90000)
        items.append({
            "id": f"i{k}", "printedName": rng.choice(DRINK if alcohol else FOOD), "readableName": None,
            "qty": qty, "unitPrice": rate, "amount": qty * rate, "kind": "alcohol" if alcohol else "food",
            "confidence": "high", "isVoid": False, "source": "ai", "edited": False, "kindBy": "ai",
        })
    food = sum(i["amount"] for i in items if i["kind"] == "food")
    alc = sum(i["amount"] for i in items if i["kind"] == "alcohol")
    all_items = food + alc

    charges = []   # bill lines
    truth = []     # per charge: list of (group, exact Fraction amount)
    features = []

    def add(label, typ, amount, parts):
        cid = f"c{len(charges)}"
        charges.append({"id": cid, "label": label, "type": typ, "amount": amount, "confidence": "high",
                        "source": "ai", "edited": False})
        truth.append({"id": cid, "parts": parts})

    if inclusive:
        # Prices include GST; the tax lines are only a breakdown. People just pay for what they had.
        tax = half_up(F(all_items) * F(5, 105))
        add("CGST 2.5%", "cgst", tax // 2, [])
        add("SGST 2.5%", "sgst", tax - tax // 2, [])
        features.append("inclusive")
        total = all_items
        unprinted = 0
    else:
        discount = 0
        factor = F(1)
        if rng.random() < 0.2:
            pct = rng.choice([5, 10, 15, 20])
            discount = -half_up(F(all_items * pct, 100))
            factor = F(all_items + discount, all_items)
            add(f"Discount {pct}%", "discount", discount, [("all", F(discount))])
            features.append("discount")
        sc = 0
        if rng.random() < 0.4:
            sc_rate = rng.choice([5, 7.5, 10])
            sc = half_up(F(all_items) * factor * F(str(sc_rate)) / 100)
            add(f"Service Charge {sc_rate}%", "service_charge", sc, [("all", F(sc))])
            features.append("service_charge")
        gst_on_sc = sc != 0 and discount == 0 and rng.random() < 0.5
        if food > 0 and rng.random() < 0.9:
            half = rng.choice([F(5, 2), F(5, 2), F(5, 2), F(9)])
            base = F(food) * factor + (sc if gst_on_sc else 0)
            g = half_up(base * half / 100)
            labelled = rng.random() < 0.85
            for name, typ in (("CGST", "cgst"), ("SGST", "sgst")):
                label = f"{name} @ {float(half):g}%" if labelled else name
                if gst_on_sc:
                    on_sc = F(g) * sc / base
                    parts = [("food", F(g) - on_sc), ("all", on_sc)]
                else:
                    parts = [("food", F(g))]
                add(label, typ, g, parts)
            features.append("gst_on_sc" if gst_on_sc else "gst")
        if alc > 0 and rng.random() < 0.6:
            vrate = rng.choice([F(11, 2), F(10), F(29, 2), F(20), F(25)])
            v = half_up(F(alc) * factor * vrate / 100)
            label = f"VAT @ {float(vrate):g}%" if rng.random() < 0.8 else "VAT"
            add(label, "vat", v, [("alcohol", F(v))])
            features.append("vat")
            if rng.random() < 0.25:
                cess = half_up(F(v) * 20 / 100)
                add("Cow cess @ 20%", "cess", cess, [("alcohol", F(cess))])
                features.append("cess")
        if rng.random() < 0.15:
            p = rng.randint(2, 6) * 1000
            add("Packaging", "packaging", p, [("all", F(p))])
            features.append("packaging")
        computed = all_items + sum(c["amount"] for c in charges)
        unprinted = 0
        r = rng.random()
        if r < 0.25:
            ro = rupees(F(computed, 100)) * 100 - computed
            if ro:
                add("Round Off", "round_off", ro, [("all", F(ro))])
                features.append("round_off")
        elif r < 0.5:
            unprinted = rupees(F(computed, 100)) * 100 - computed
            if unprinted:
                features.append("unprinted_rounding")
        total = all_items + sum(c["amount"] for c in charges) + unprinted

    # The AI sometimes tags a dish as a drink or the reverse. When printed tax lines cover both groups, the
    # code should notice from the arithmetic and fix the tag; the true answer still uses the real kind.
    has_g = any(c["type"] == "cgst" and "%" in c["label"] for c in charges)
    has_v = any(c["type"] == "vat" and "%" in c["label"] for c in charges)
    if not inclusive and has_g and has_v and len(items) >= 2 and rng.random() < 0.3:
        it = rng.choice(items)
        it["trueKind"] = it["kind"]
        it["kind"] = "alcohol" if it["kind"] == "food" else "food"
        features.append("wrong_tag")

    people = [f"p{k}" for k in range(n_people)]
    ticks = {}
    for it in items:
        r = rng.random()
        if r < 0.1:
            who = []
        elif r < 0.25:
            who = list(people)
        else:
            who = rng.sample(people, rng.randint(1, min(len(people), 4)))
        ticks[it["id"]] = sorted(who, key=people.index)

    bill = {"restaurant": f"Random {idx}", "billDate": None, "items": items, "charges": charges,
            "subtotalPrinted": None, "totalPrinted": total}
    return {"id": idx, "features": features, "bill": bill, "people": people, "ticks": ticks,
            "truth": truth, "inclusive": inclusive, "unprinted": unprinted}


# ---------------------------------------------------------------- the rules, exactly

def exact_shares(case):
    """Each person's exact share (Fraction of paise), plus the unclaimed holder, from the PRD rules."""
    bill, people = case["bill"], case["people"]
    holders = people + [UNCLAIMED]
    share = {p: F(0) for p in holders}
    group = {p: {"food": F(0), "alcohol": F(0), "all": F(0)} for p in holders}
    allocations = {p: 0 for p in holders}   # how many rounded splits touch this person

    # Items: whoever ticked an item shares its whole amount equally. Nobody: held aside as unclaimed.
    for it in bill["items"]:
        who = case["ticks"][it["id"]] or [UNCLAIMED]
        part = F(it["amount"], len(who))
        for p in who:
            share[p] += part
            group[p][it.get("trueKind", it["kind"])] += part
            group[p]["all"] += part
            if len(who) > 1:
                allocations[p] += 1

    def spread(amount, g):
        weights = {p: group[p][g] for p in holders}
        total = sum(weights.values())
        if total == 0:   # nobody had anything in that group: share across everything
            weights = {p: group[p]["all"] for p in holders}
            total = sum(weights.values())
        for p in holders:
            if weights[p]:
                share[p] += amount * weights[p] / total
                allocations[p] += 1

    # Taxes and charges: each part goes to the people in its group, by what they had in that group (T1-T7).
    for t in case["truth"]:
        for g, amount in t["parts"]:
            spread(amount, g)
    # Rounding the bill didn't print is shared across everything, so shares add up to the bill.
    if case["unprinted"]:
        spread(F(case["unprinted"]), "all")
    return share, allocations


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
    seed = int(sys.argv[2]) if len(sys.argv) > 2 else 20261229
    out = sys.argv[3] if len(sys.argv) > 3 else "evals/money/cases.json"
    rng = random.Random(seed)
    cases = []
    for k in range(n):
        c = make_bill(rng, k)
        share, alloc = exact_shares(c)
        total = sum(share.values())
        assert total == c["bill"]["totalPrinted"], (k, total, c["bill"]["totalPrinted"])
        c["expected"] = {p: [share[p].numerator, share[p].denominator] for p in share}
        c["allocations"] = alloc
        del c["truth"]
        cases.append(c)
    with open(out, "w") as f:
        json.dump({"seed": seed, "cases": cases}, f, separators=(",", ":"))
    feats = {}
    for c in cases:
        for x in c["features"]:
            feats[x] = feats.get(x, 0) + 1
    print(f"{n} bills, seed {seed} -> {out}")
    print("features:", dict(sorted(feats.items())))


if __name__ == "__main__":
    main()
