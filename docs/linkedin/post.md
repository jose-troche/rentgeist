# LinkedIn post (companion to the article)

**Attach:** rent-heatmap.png
**Alt text:** Heatmap of year-over-year rent change in the 25 largest U.S. metros over the last 24 months. Red means rents rose, blue means they fell. San Francisco turns deep red in 2026, while Denver, Phoenix, San Antonio, Tampa and Dallas stay near zero or below. Data Provided by Zillow Group.

---

Typical U.S. rent: $1,913 a month, up 2.9% from a year ago.

Adjusted for inflation, it's actually down 0.5%.

Every number on that page, and every square in this heatmap, was computed by a database running inside your browser tab. Not on a server somewhere. On your phone or laptop.

That database is DuckDB, and it's the reason I built Rentgeist: a free site that maps rents across every U.S. county, compares them with inflation and HUD's Fair Market Rents, and lets you ask questions in plain English.

A few things that surprised me along the way:

→ Half a million ZIP-code rent records compress to about 2 MB.
→ When you open a county, DuckDB downloads only that state's ZIP file, and only the columns it needs.
→ It can line up each month of rent with the inflation number that had actually been published by then. No hindsight.
→ Hosting costs $0. Your device does the work.

In the article: why DuckDB has become one of the most popular data tools around, how Rentgeist works, where the data comes from, and what the map shows about San Francisco, Chicago and the Sun Belt.

Article: [link]
Try it: rentgeist.troche.workers.dev

#DuckDB #DataEngineering #RentalHousing
