-- Read-only preflight for the Phase 1B duplicate-protection migration.
-- Run against an isolated copy and review every returned row before applying 0031.

SELECT user_id, lower(btrim(name)) AS normalized_name,
       lower(btrim(coalesce(issuer, ''))) AS normalized_issuer,
       count(*) AS duplicate_count
FROM candidate_certification
GROUP BY user_id, normalized_name, normalized_issuer
HAVING count(*) > 1;

SELECT user_id, lower(btrim(title)) AS normalized_title,
       lower(btrim(description)) AS normalized_description,
       coalesce(achieved_month, DATE '0001-01-01') AS normalized_month,
       count(*) AS duplicate_count
FROM candidate_achievement
GROUP BY user_id, normalized_title, normalized_description, normalized_month
HAVING count(*) > 1;

SELECT user_id, lower(btrim(url)) AS normalized_url, count(*) AS duplicate_count
FROM candidate_professional_link
GROUP BY user_id, normalized_url
HAVING count(*) > 1;

-- No duplicate row may be deleted automatically. Resolve duplicates by an owner-scoped,
-- explicitly reviewed merge or dismissal, then re-run these queries until they return no rows.
