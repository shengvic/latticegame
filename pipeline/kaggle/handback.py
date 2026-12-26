def hand_back(folder, user, slug, notes, log):
    """Publish a folder as a NEW private dataset of the kernel's owner and say which name it got.
    A kernel's own credentials may create datasets but not update them ('datasets.update' is denied), so the caller
    passes a name that does not exist yet (e.g. lattice-images-r5); if it is taken, <slug>-<HHMMSS> is used instead.
    The log line 'HANDED BACK as dataset <name>' is what the caller reads."""
    import time
    from kagglehub.datasets_helpers import _create_dataset
    from kagglehub.gcs_upload import upload_files_and_directories
    from kagglehub.handle import parse_dataset_handle
    from kagglesdk.blobs.types.blob_api_service import ApiBlobType

    for attempt in range(4):
        name = slug if attempt == 0 else f"{slug}-{time.strftime('%H%M%S')}"
        try:
            tokens = upload_files_and_directories(folder, item_type=ApiBlobType.DATASET, ignore_patterns=[], quiet=True)
            _create_dataset(parse_dataset_handle(f"{user}/{name}"), tokens)
            log(f"HANDED BACK as dataset {name}")
            return name
        except Exception as e:
            body = getattr(getattr(e, "response", None), "text", "") or ""
            log(f"hand-back attempt {attempt + 1} failed for {name}: {type(e).__name__}: {str(e)[:300]} {body[:300]}")
            time.sleep(15)
    return None
