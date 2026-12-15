"""Native source emission for a single explicitly ordered transfer."""


def render_transfer(i, rule, expr):
    k = rule.resource
    return [f'def phase_{i}(s, r, p):',
            f'    if not {expr(rule.guard)}:',
            "        return ('GUARD_FALSE', 0)",
            f'    amount = {expr(rule.amount)}',
            '    if amount <= 0:',
            "        return ('INVALID_AMOUNT', 0)",
            f'    if s[{k!r}] < amount:',
            "        return ('INSUFFICIENT_RESOURCE', 0)",
            f'    debit, credit = s[{k!r}] - amount, r[{k!r}] + amount',
            f'    s[{k!r}], r[{k!r}] = debit, credit',
            "    return ('APPLIED', amount)", '']


def call_transfer(i, rule):
    s, r = rule.sender, rule.receiver
    return [f'        outcome, amount = phase_{i}(self.groups[{s.group!r}][{s.index}].state, self.groups[{r.group!r}][{r.index}].state, self.parameters)',
            f"        self.transfer_outcomes.append({{'phase': {i}, 'status': outcome, 'amount': amount}})"]
