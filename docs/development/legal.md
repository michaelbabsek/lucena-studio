# Legal pages

Not legal advice. The texts follow German and EU law and describe what this program does; whoever runs an installation is
responsible for them.

[`scripts/legal.mjs`](../../scripts/legal.mjs) writes `legal/<de|en>/` with `imprint`, `privacy`, `terms` and `licences`. They
are plain HTML, so they can be read without the program. They exist only if the operator is set, in the environment or in `.env`:

```sh
LUCENA_LEGAL_NAME="First Last"
LUCENA_LEGAL_ADDRESS="Street 1, 12345 Town"        # commas become lines
LUCENA_LEGAL_EMAIL=contact@example.org
LUCENA_LEGAL_SOURCE=https://github.com/<owner>/<repository>   # has to be readable for everybody
# LUCENA_LEGAL_PHONE=…  LUCENA_LEGAL_VAT=…
```

The app then links to them below the files, in the account window and where people sign in. With an operator set,
`cloudflare.mjs --deploy` refuses anything that is not committed and pushed, because the licences page links to the source of
exactly this version.

## When the program changes

| Change | Then |
| ------ | ---- |
| Another service, another host in the content security policy, other data in the account | Privacy policy in both languages, and the date |
| Supabase in another region than Ireland, another host than Cloudflare | Privacy policy |
| Dependencies | `node scripts/notices.mjs` writes `web/public/notices.txt` anew; `THIRD_PARTY.md` |
| An engine or network | Licences page and `THIRD_PARTY.md` |

The date of the texts is `DATE` in `legal.mjs`. Changes of the terms to the disadvantage of users need their consent.

## What the operator does outside the program

- Keep a copy of the data processing agreements. Both are part of the terms that one accepts with the account:
  [Supabase](https://supabase.com/legal/dpa), [Cloudflare](https://www.cloudflare.com/cloudflare-customer-dpa/).
- Keep a record of processing (Art. 30 GDPR): purpose, kinds of data and people, recipients, countries, periods, security. The privacy
  policy has all of it.
- Answer requests of users within a month. Report a breach to the authority within 72 hours, unless it is unlikely to be a risk.

## Before charging money

Nothing of this is built. It has to be there before the first sale to consumers in Germany:

- a registered trade, tax registration, and the legal notice with the address of the business;
- prices with all taxes, the terms of the subscription (contents, term, renewal), and an order button that says
  "zahlungspflichtig bestellen" or the like, with a confirmation by e-mail (sections 312i and 312j BGB);
- information about the right of withdrawal with the model form, and a function "Vertrag widerrufen" in the page (section 356a BGB);
- a button "Verträge hier kündigen" that also works without signing in (section 312k BGB);
- the payment service in the privacy policy and an agreement with it;
- permission of the club for its wordmark, of all authors for whatever is not to be under the GPL, and an answer of Lichess and
  Chess.com on commercial use of their interfaces.

The GPL allows charging, but everybody who has the page may change and share it. So only what a server provides, such as more
storage, can really be kept for those who pay. A function that runs in the browser cannot.
