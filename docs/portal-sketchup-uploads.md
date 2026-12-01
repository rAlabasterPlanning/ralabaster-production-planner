# SketchUp attachments

Customer order and quotation requests accept `.skp` attachments. Both upload flows use `RALAB_REQUEST_LINES.uploadOptions` to send SketchUp files as `application/vnd.sketchup.skp`, including browsers that report an empty or generic MIME type.

The production `portal-files` bucket was updated on 2026-12-01 with this idempotent configuration change:

```sql
update storage.buckets
set allowed_mime_types = array(
  select distinct mime
  from unnest(allowed_mime_types || array['application/vnd.sketchup.skp']) as mime
  order by mime
)
where id = 'portal-files' and allowed_mime_types is not null;
```

The bucket remains private with its existing customer folder policies and 10 MiB size limit. `application/octet-stream` is not added to the bucket allowlist.

Validation: `node --test tests/grouped-order-request.test.cjs` covers SKP submission, attachment references, existing PDF MIME types, retry identity and the upload size limit. The actual customer file was not provided; it was not uploaded or submitted by the agent.
