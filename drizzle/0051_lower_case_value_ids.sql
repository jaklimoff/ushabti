-- An id stored in upper case names no option, person or task: every reader of
-- a value compares text. Only the types that hold ids are touched, so a text
-- value keeps its own case.
UPDATE "task_values" AS tv
SET "value" = to_jsonb(lower(tv."value" #>> '{}'))
FROM "properties" AS p
WHERE p."id" = tv."property_id"
  AND p."type" IN ('select', 'iteration', 'person')
  AND jsonb_typeof(tv."value") = 'string'
  AND (tv."value" #>> '{}') <> lower(tv."value" #>> '{}');--> statement-breakpoint
-- A list keeps its order, and an id that now reads twice is kept once.
UPDATE "task_values" AS tv
SET "value" = (
  SELECT coalesce(jsonb_agg(to_jsonb(d.e) ORDER BY d.ord), '[]'::jsonb)
  FROM (
    SELECT DISTINCT ON (lower(t.x)) lower(t.x) AS e, t.ord
    FROM jsonb_array_elements_text(tv."value") WITH ORDINALITY AS t(x, ord)
    ORDER BY lower(t.x), t.ord
  ) AS d
)
FROM "properties" AS p
WHERE p."id" = tv."property_id"
  AND p."type" IN ('multi_select', 'relation')
  AND jsonb_typeof(tv."value") = 'array'
  AND tv."value"::text <> lower(tv."value"::text);
