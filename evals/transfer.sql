-- Private read-only summary. Only deliberately enrolled comparisons enter the
-- denominator. Bind :as_of to a Unix timestamp to repeat a historical cutoff.
WITH clock AS (SELECT coalesce(:as_of, unixepoch()) AS t),
cohort AS (
 SELECT version,predict,started_at,
   CASE WHEN taught_at<=t THEN taught_at ELSE 0 END AS taught,
   CASE WHEN finished_at<=t THEN finished_at ELSE 0 END AS finished,
   CASE WHEN opened_at<=t THEN opened_at ELSE 0 END AS opened,
   CASE WHEN answered_at<=t THEN answered_at ELSE 0 END AS answered,
   assisted,repeated,verdict,t
 FROM application_checks,clock
 WHERE comparison=1 AND started_at<=t
), events AS (
 SELECT *,
   taught>0 AND t>taught+604800 AS closed,
   taught>0 AND opened-taught BETWEEN 259200 AND 604800 AS returned,
   taught>0 AND answered-taught BETWEEN 259200 AND 604800 AS attempted
 FROM cohort
), scored AS (
 SELECT *, attempted AND NOT assisted AND NOT repeated AS independent,
   (closed OR (taught=0 AND t>started_at+604800)) AS mature
 FROM events
)
SELECT version, CASE predict WHEN 1 THEN 'predict' ELSE 'example' END AS format,
 count(*) AS assigned,
 sum(taught=0) AS not_taught,
 sum(taught>0 AND NOT closed) AS window_pending,
 sum(mature) AS mature_assignments,
 sum(closed) AS closed_lessons,
 sum(closed AND returned) AS returned,
 sum(closed AND NOT attempted) AS missed_window,
 sum(closed AND answered>taught+604800) AS late_answers,
 sum(closed AND attempted AND assisted) AS with_help,
 sum(closed AND attempted AND repeated) AS practiced_again,
 sum(closed AND independent) AS independent,
 sum(closed AND independent AND verdict='right') AS successes,
 round(avg(CASE WHEN closed AND independent THEN verdict='right' END),3) AS success_if_independent,
 round(avg(CASE WHEN mature THEN independent AND verdict='right' END),3) AS success_per_assignment,
 count(CASE WHEN closed AND attempted AND finished>0 AND opened>0 THEN 1 END) AS timed,
 round(avg(CASE WHEN closed AND attempted AND finished>0 AND opened>0
                THEN finished-started_at+answered-opened END),1) AS mean_elapsed_seconds
FROM scored GROUP BY version,predict ORDER BY version,predict;
