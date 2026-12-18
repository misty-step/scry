# Atlas

## Two questions

Where is the thing I wanted to learn? Start with every current topic, including the ones that have never produced a review. Put related topics together, give each one its real name, and let a learner switch the organizing principle to study priority. Priority puts controls beside each topic, even when a library spans many pages. Opening a topic exposes its concepts and the same controls. A stage filter narrows what is shown. The words “Focus topic” and “Pause topic” describe what will change.

What has stayed with me? Keep the same selection when switching to Currents. Show new concepts on the time axis at creation, even if there is no review yet. Start each card’s curve at a direct scored review. The average describes the memories with an estimate at that instant. Its population changes as new cards enter. A rising average alone cannot establish an improvement in retention.

## Scale and interaction

- At one memory, read a single line, the exact review resets and the date of arrival. No decorative curves.
- At several dozen concepts, keep titles and phase marks visible together. In the grid an open circle means queued, half means learning and solid means mastering. Above twelve concepts use twelve proportional marks with the exact counts available to assistive technology and on hover.
- In Subjects, above a page of topics, summarize each group and step down into pages of 24. Keep the current group, search, stage and place available on return. This uses the change of granularity described in [Frey’s level-of-detail grids](https://onlinelibrary.wiley.com/doi/10.1111/cgf.14537) and the hierarchy of [FacetZoom](https://mt.inf.tu-dresden.de/cnt/uploads/2008-CHI-FacetZoom.pdf). The ordering here is deterministic.
- On the time axis, aggregate every matching memory into 121 samples and 40 recall bands. The line gives the mean over available estimates. Shade each band by its share of that sample. Show up to 18 reviewed questions on a page, grouped under their concepts. Hover or focus a row to overlay its curve. Open it to inspect the latest 128 transitions within the period. A chart uses Scry’s [FSRS-4.5](https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm) scheduler function. A sample is an estimate of recall after the most recent review. Each review tick counts an attempt, regardless of verdict.
- Browser work is bounded. The server still reads the learner’s current concepts and scans matching review history for each request. The large example uses cohorts. A separate Go benchmark exercises a million individual histories in the reducer. Before claiming support for million-item accounts, measure SQLite read latency and peak memory under concurrent learners. Cache versioned subject summaries and time tiles at progressively coarser resolutions if those reads dominate. Rebuild on edits, deletes, review corrections and restores.

## Semantic grouping and decision models

This release uses an inspectable vocabulary plus common words learned from the library’s own titles. Subject names and nearest related words can match a search. Exact restricts the match to a phrase in a title. Groups are a lens over existing organization and never change stored parentage or priority. These English groups are coarse. For example, the same word might refer to a musical key or an encryption key.

For a deeper version, compare the present baseline with [BERTopic’s embedding, clustering and labeling approach](https://arxiv.org/abs/2203.05794). Compute on changed topics, partition by learner, keep cluster identities stable between visits and preserve manual placement. Use [LITA’s approach to ambiguous assignments](https://arxiv.org/abs/2412.12459) to limit the expensive decisions. Ask a calibrated binary model whether a specific candidate topic belongs beside a named group of neighbors. A sufficiently confident result could suggest a second place to find that topic. On ambiguity or failure, keep ordinary title search and the existing group. Never let that decision change review order.

Evaluate with learner-labeled matches and ambiguous pairs, including multidisciplinary topics, short titles and non-English libraries. Test whether people can find a forgotten queued topic, bring it forward, identify what faded last month and reverse a mistaken move. Measure time, successful finds, mistaken changes and corrections against the current Topics list. Assess return visits and delayed recall separately. No engagement gain follows from a visual walkthrough.
