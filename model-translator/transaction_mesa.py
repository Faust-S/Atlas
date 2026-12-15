"""Emit a native, pre-funded, all-or-nothing bundle. No runtime import."""


def render_transaction(i, rule, expr):
    lines = [f'def phase_{i}(groups, p):', '    plan = []']
    leg_maps = []
    for j, leg in enumerate(rule.legs):
        start = len(lines)
        a, b, k = leg.sender, leg.receiver, leg.resource
        lines.extend([f'    s = groups[{a.group!r}][{a.index}].state',
                      f'    r = groups[{b.group!r}][{b.index}].state',
                      f'    if not {expr(leg.guard)}:',
                      f"        return ('GUARD_FALSE', {j}, [])",
                      f'    amount = {expr(leg.amount)}',
                      '    if amount <= 0:',
                      f"        return ('INVALID_AMOUNT', {j}, [])",
                      f'    plan.append(({(a.group,a.index,k)!r}, {(b.group,b.index,k)!r}, amount))'])
        leg_maps.append((start, len(lines)-1))
    lines.extend(['    def account(key):', '        group, index, resource = key', '        return groups[group][index].state[resource]',
                  '    outgoing = {}', '    delta = {}',
                  '    for j, (a, b, amount) in enumerate(plan):',
                  '        outgoing[a] = outgoing.get(a, 0) + amount',
                  '        if outgoing[a] > account(a):',
                  "            return ('INSUFFICIENT_RESOURCE', j, [])",
                  '        delta[a] = delta.get(a, 0) - amount',
                  '        delta[b] = delta.get(b, 0) + amount',
                  '    new = {key: account(key) + change for key, change in delta.items()}',
                  '    for (group, index, resource), balance in new.items():',
                  '        groups[group][index].state[resource] = balance',
                  "    return ('APPLIED', None, [amount for a, b, amount in plan])", ''])
    return lines, leg_maps


def call_transaction(i):
    return [f'        status, failed_leg, amounts = phase_{i}(self.groups, self.parameters)',
            f"        self.transaction_outcomes.append({{'phase': {i}, 'status': status, 'failed_leg': failed_leg, 'amounts': amounts}})"]
