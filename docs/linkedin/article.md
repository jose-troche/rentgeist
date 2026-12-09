# The database is in your browser tab

*How I built Rentgeist, a free rent-market explorer that runs on DuckDB inside your browser, and what the data says right now.*

![Heatmap titled "Where rent growth is heating up". Rows are the 25 largest U.S. metros, columns are the last 24 months, and each cell is colored by year-over-year rent change: red for rising, blue for falling. San Francisco turns deep red through 2026. Chicago stays warm the whole time. Washington, DC fades from red to neutral. Denver, Phoenix, San Antonio, Tampa and Dallas sit near zero or in light blue for most of the period. Source: Zillow Observed Rent Index (ZORI). Data Provided by Zillow Group.](rent-heatmap.png)

*Year-over-year rent change in the 25 largest U.S. metros, November 2024 to October 2026. Red means rents rose compared with a year earlier, blue means they fell. Data Provided by Zillow Group.*

Open [rentgeist.troche.workers.dev](https://rentgeist.troche.workers.dev) and watch the small pill in the top-right corner. For a second or two it says "Loading engine." Then it says "DuckDB v1.5.4 · ready."

In that moment your browser downloaded a complete analytical database and started it, right there in the tab. Every chart you see after that, including the heatmap above, is computed on your own device. No database server answers your clicks. There isn't one.

I built Rentgeist to see how far that idea goes. It turns out: pretty far.

## What Rentgeist is

Rentgeist is a free, non-commercial website about the U.S. rental market. It answers simple questions with real data:

- What does a typical rental cost right now, and how fast is that changing?
- Where are rents rising, and where are they falling?
- Is rent growing faster or slower than everything else, once you account for inflation?
- In a given county, how does market rent compare with the government's Fair Market Rent, and how much of a typical income does it take?
- Which counties look most like mine?

When I captured these numbers, a typical U.S. rental cost **$1,913** a month, **2.9% more** than a year earlier. After adjusting for inflation, though, rents were **down 0.5%**: they rose a little more slowly than prices in general. Only about **5% of counties** saw rents fall outright. And market rent was typically **about 10% above** HUD's two-bedroom Fair Market Rent, the benchmark that housing assistance programs use.

The heatmap tells the regional story at a glance. San Francisco went from middle of the pack to the hottest market in the country during 2026. Chicago has run warm for two straight years. Washington, DC cooled from one of the hottest markets in late 2024 to roughly flat. Much of the Sun Belt, including Denver, Phoenix, San Antonio, Tampa and Dallas, has hovered around zero or below for most of that time.

## What you can do on the site

- **Pulse.** The headline numbers, an animated "race" of the fastest-rising metros, the heatmap above, and the counties with the biggest recent moves.
- **Map.** Every county, colored by rent growth, by its gap to the Fair Market Rent, or by rent as a share of income. Press play to watch two years go by.
- **Place pages.** Click any county for its rent history, its peak and low points, how affordable it is, and rents by ZIP code.
- **Compare.** Pick a county and Rentgeist finds the eight counties most similar to it, then charts them side by side.
- **SQL Lab.** For the curious: type a question in SQL, the language databases speak, or tap one of thirteen examples.
- **Ask Rentgeist.** Ask in plain English. An AI writes the query, your browser runs it, and you get a chart plus the exact query it used, so you can check its work.

## Where the data comes from

Four public sources, refreshed automatically:

| Source | What it tells us | How often it updates |
|---|---|---|
| Zillow Observed Rent Index (ZORI) | Typical market rent by metro, county and ZIP code | Monthly |
| U.S. Bureau of Labor Statistics, Consumer Price Index | Inflation, so rents can be compared in "real" terms | Monthly |
| U.S. Census Bureau, American Community Survey | Household incomes, renter counts, rent burden | Yearly |
| U.S. Department of Housing and Urban Development (HUD) | Fair Market Rents by county | Yearly (each October) |

Together that's about 680,000 rows of data: nearly half a million ZIP-code months, 97,000 county months, more than 750 metro areas and 3,231 counties. Compressed, all of it fits in **about 2 MB**, smaller than a single photo from your phone.

**How fresh is it?** A pipeline rebuilds everything on the 18th of each month, a couple of days after Zillow publishes its update. Rent data runs about six weeks behind the calendar. As I write this in early December, the latest month is October 2026. Inflation numbers follow the same monthly rhythm. Census and HUD numbers change once a year.

One real-world wrinkle: the government did not publish inflation figures for October 2025 because of the federal shutdown. Rentgeist fills that single month by averaging its neighbors and flags it as estimated.

## Why everyone is talking about DuckDB

DuckDB is an open-source database that came out of CWI, the Dutch national research institute for mathematics and computer science. In a few years it went from research project to one of the most-used data tools around. The project passed 40,000 stars on GitHub in August, and its Python package alone now gets over 50 million downloads a month.

Here's why, in plain terms:

1. **It runs wherever your data is.** Most databases are servers: big programs you install, configure and keep running. DuckDB is a library that runs inside whatever program needs it: a Python notebook, a phone app, or a web page. Nothing to install, nothing to keep running.
2. **It's built for questions about lots of rows at once.** Think "what's the average rent by state over five years," not "update customer 4,182." For that kind of question, it reads data column by column and uses every core of your machine, which makes it remarkably fast.
3. **It reads files directly.** Point it at a spreadsheet export, a data file or a URL, and it queries it in place, with no loading step first.
4. **It only fetches what it needs.** With modern file formats like Parquet, DuckDB can pull just the few columns and rows a question touches, even from a file sitting on a website.
5. **It speaks a friendlier SQL.** It adds conveniences that save analysts a lot of typing, plus some genuinely clever features. More on one of those below.
6. **It's free.** It's MIT-licensed open source. A fun coincidence: Cloudflare, where Rentgeist runs, sponsors DuckDB's download bandwidth.

## How DuckDB powers Rentgeist

**DuckDB runs in your browser.** There's a version of DuckDB compiled to WebAssembly, a format browsers can run at close to native speed. When you open Rentgeist, your browser downloads the engine once, starts it in the background, and from then on every chart is a query your own device runs.

**The data stays in files on a server, and DuckDB reads only the pieces it needs.** Think of a library. Instead of carrying the whole library home, you check the index, walk to one shelf and copy two pages. When you open a county's page, DuckDB reads only that state's ZIP-code file, and within it only the columns the chart uses. Every chart on the site has a "Show SQL" option that reports exactly how many bytes it fetched compared with the total, so you can watch this happen.

**It answers "as it was known at the time."** Comparing rent to inflation sounds simple, but inflation numbers come out weeks after the month they describe. DuckDB has a feature called an ASOF join that matches each month of rent with the latest inflation number that had actually been published by then, with no peeking into the future. The site uses the same trick to compare rent with the Fair Market Rent that was in effect that month, and with the income data that was available then.

**It finds look-alikes.** Every county gets a small "fingerprint" of six numbers: rent level, recent growth, three-year growth, rent-to-income, share of renters and rent burden. DuckDB measures the distance between fingerprints to find the eight counties most like the one you picked.

**It lets an AI do analysis safely.** Ask Rentgeist sends your question to a language model. The model writes a query, your browser runs it, and the model reads the results. If the query has a mistake, DuckDB's error message goes back to the model, which fixes it and tries again. Before any query runs, DuckDB's own parser checks that it only reads data and changes nothing. You always see the final chart and the exact query behind it.

## Where it runs, and what it costs

All of it runs on Cloudflare's free plan. A small Worker serves the website and the data files. The data itself sits in Cloudflare's key-value storage, split into one-megabyte pieces so DuckDB can ask for just the pieces it needs. The monthly data refresh runs on GitHub Actions. The hosting bill is zero.

The heavy lifting happens on your device, which is exactly why it's cheap to run. Every visitor brings their own computer.

## How I built it

I designed Rentgeist and wrote its requirements. Claude was my engineering partner for the specs, the code, roughly 200 automated tests across four browsers, and the deployment. My job was direction, review, and using the app as a skeptical first customer. When something felt wrong, like a chat answer that took too long or a gallery card that seemed to do nothing on my phone, we traced it, fixed it and added a test for it.

## Try it

Visit [rentgeist.troche.workers.dev](https://rentgeist.troche.workers.dev). Start with the heatmap, then click a county you know. If you like SQL, open the SQL Lab and tap "Read one state of ZIP data" to watch DuckDB skip the files it doesn't need. If you don't, ask Rentgeist a question in plain English.

The source code is on GitHub at [github.com/jose-troche/rentgeist](https://github.com/jose-troche/rentgeist).

---

*Rent index: Zillow Observed Rent Index (ZORI). Data Provided by Zillow Group. Also: HUD Fair Market Rents, U.S. Census Bureau American Community Survey, and U.S. Bureau of Labor Statistics CPI-U. Rentgeist is an independent, non-commercial educational project. It is not affiliated with, sponsored by or endorsed by Zillow Group, and nothing on it is financial or real-estate advice.*
