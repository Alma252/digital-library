import hashlib
import os
import tempfile
import uuid
import zipfile
from pathlib import Path

from django.conf import settings
from rest_framework.exceptions import APIException


class FileTooLarge(APIException):
    status_code = 413
    default_detail = "حجم فایل از حد مجاز بیشتر است."
    default_code = "file_too_large"

    def __init__(self):
        super().__init__()
        self.extra = {"max_size_bytes": settings.MAX_RESOURCE_FILE_SIZE}


class UnsupportedFileType(APIException):
    status_code = 415
    default_detail = "فقط فایل PDF و EPUB پذیرفته می‌شود."
    default_code = "unsupported_file_type"


def _extension_for(uploaded_file):
    name = str(getattr(uploaded_file, "name", "") or "")
    suffix = Path(name.replace("\\", "/")).suffix.lower()
    return {".pdf": "pdf", ".epub": "epub"}.get(suffix)


def detect_file_type(uploaded_file):
    extension_type = _extension_for(uploaded_file)
    if extension_type is None:
        raise UnsupportedFileType()

    try:
        uploaded_file.seek(0)
        header = uploaded_file.read(5)

        if header.startswith(b"%PDF-"):
            actual_type = "pdf"
        else:
            actual_type = None
            uploaded_file.seek(0)

            try:
                with zipfile.ZipFile(uploaded_file) as archive:
                    entries = archive.infolist()
                    names = archive.namelist()

                    if (
                        entries
                        and entries[0].filename == "mimetype"
                        and entries[0].compress_type == zipfile.ZIP_STORED
                        and entries[0].file_size == len(b"application/epub+zip")
                        and archive.read(entries[0]) == b"application/epub+zip"
                        and "META-INF/container.xml" in names
                    ):
                        actual_type = "epub"
            except (OSError, ValueError, zipfile.BadZipFile, KeyError):
                actual_type = None

        if actual_type != extension_type:
            raise UnsupportedFileType()

        return actual_type
    finally:
        uploaded_file.seek(0)


def store_uploaded_file(uploaded_file):
    max_size = settings.MAX_RESOURCE_FILE_SIZE
    reported_size = getattr(uploaded_file, "size", None)

    if reported_size is not None and reported_size > max_size:
        raise FileTooLarge()

    file_type = detect_file_type(uploaded_file)
    storage_root = Path(settings.PRIVATE_FILE_STORAGE_ROOT)

    relative_path = Path(uuid.uuid4().hex[:2]) / (
        f"{uuid.uuid4().hex}.{file_type}"
    )
    destination = storage_root / relative_path
    destination.parent.mkdir(parents=True, exist_ok=True)

    digest = hashlib.sha256()
    total_size = 0
    temporary_path = None

    try:
        uploaded_file.seek(0)

        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=destination.parent,
            prefix=".upload-",
            delete=False,
        ) as temporary_file:
            temporary_path = Path(temporary_file.name)

            for chunk in uploaded_file.chunks():
                total_size += len(chunk)
                if total_size > max_size:
                    raise FileTooLarge()

                digest.update(chunk)
                temporary_file.write(chunk)

        if total_size == 0:
            raise UnsupportedFileType()

        os.replace(temporary_path, destination)
        temporary_path = None

        return {
            "stored_path": relative_path.as_posix(),
            "size": total_size,
            "sha256": digest.hexdigest(),
            "file_type": file_type,
        }
    finally:
        uploaded_file.seek(0)

        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
