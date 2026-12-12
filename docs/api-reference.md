# مستندات مرجع API — کتابخانه دیجیتال

> این سند رفتار دقیق سرور را شرح می‌دهد (قوانین دسترسی، سابقه‌ی عملیات، داده‌ی نمونه). قرارداد فرانت و بک، به‌همراه نکات فرانت‌اند، در [`api-contract.md`](api-contract.md) است؛ در صورت اختلاف، ابتدا کد را بررسی کنید و هر دو سند را اصلاح کنید.

## کلیات

| مورد | مقدار |
|---|---|
| مسیر پایه | `/api/` (احراز هویت زیر `/api/auth/`) |
| قالب داده | JSON با UTF-8 (به‌جز آپلود فایل که `multipart/form-data` است) |
| احراز هویت | JWT؛ هدر `Authorization: Bearer <access>` |
| عمر توکن‌ها | access: ۳۰ دقیقه، refresh: ۷ روز |
| محدودیت نرخ | ورود: ۵ در دقیقه، ثبت‌نام: ۱۰ در ساعت |

> اگر هدر `Authorization` با توکن نامعتبر یا منقضی فرستاده شود، حتی روی endpointهای عمومی هم پاسخ `401` می‌آید. برای درخواست ناشناس، هدر را اصلاً نفرستید.

### نقش‌ها

`admin` (مدیر کل؛ هر superuser هم مدیر حساب می‌شود)، `librarian` (کتابدار)، `user` (کاربر عادی) و کاربر ناشناس. در این سند «مدیریتی» یعنی `admin` یا `librarian`.

### قالب خطاها

همه‌ی خطاها این ساختار را دارند:

```json
{ "code": "validation_error", "message": "ورودی نامعتبر است.", "errors": { "title": ["This field is required."] } }
```

| `code` | HTTP | مورد |
|---|---|---|
| `validation_error` | 400 | ورودی نامعتبر؛ جزئیات هر فیلد در `errors` (خطای کلی با کلید `non_field_errors`) |
| `unauthorized` | 401 | توکن نیست، نامعتبر یا منقضی است |
| `forbidden` | 403 | نقش کاربر اجازه‌ی این کار را ندارد |
| `not_found` | 404 | منبع وجود ندارد یا برای کاربر قابل‌دیدن نیست؛ صفحه‌ی خارج از محدوده هم همین |
| `duplicate_file` | 409 | فایل تکراری؛ فیلد اضافه‌ی `existing_resource_id` |
| `already_exists` | 409 | رکورد یکسان از قبل وجود دارد (اشتراک فعال یا `request_id` تکراری)؛ فیلد اضافه‌ی `subscription_id` یا `request_id` |
| `last_admin` | 409 | تنزل یا غیرفعال‌کردن آخرین مدیر فعال |
| `file_too_large` | 413 | فایل بزرگ‌تر از سقف مجاز؛ فیلد اضافه‌ی `max_size_bytes` |
| `unsupported_file_type` | 415 | نوع فایل پشتیبانی نمی‌شود (فقط PDF و EPUB) |
| `throttled` | 429 | درخواست زیاد؛ فیلد اضافه‌ی `retry_after` (ثانیه) |
| سایر (مثلاً `method_not_allowed`) | 405 و … | فقط `code` و `message` |

متن پیام فیلدها ممکن است فارسی (پیام‌های خود پروژه) یا انگلیسی (اعتبارسنج‌های پیش‌فرض جنگو/DRF) باشد.

---

## احراز هویت (`/api/auth/`)

### POST `/api/auth/register/`

ثبت‌نام. دسترسی: همه. نقش کاربر جدید همیشه `user` است.

| فیلد | الزامی | توضیح |
|---|---|---|
| `username` | بله | حداقل ۳ نویسه، یکتا |
| `email` | بله | یکتا |
| `password` | بله | حداقل ۸ نویسه؛ رمز خیلی رایج، فقط‌عددی یا شبیه نام کاربری و ایمیل پذیرفته نمی‌شود |

**201:**
```json
{ "id": 7, "username": "ali", "email": "ali@example.com", "role": "user" }
```

### POST `/api/auth/login/`

ورود. دسترسی: همه.

```json
{ "username": "ali", "password": "..." }
```
**200:**
```json
{
  "access": "<jwt>",
  "refresh": "<jwt>",
  "user": { "id": 7, "username": "ali", "role": "user" }
}
```
نام کاربری یا رمز اشتباه و همچنین حساب غیرفعال، با **400** و `errors.non_field_errors` برمی‌گردد (نه 401):
```json
{
  "code": "validation_error",
  "message": "ورودی نامعتبر است.",
  "errors": { "non_field_errors": ["نام کاربری یا رمز عبور اشتباه است."] }
}
```

### POST `/api/auth/refresh/`

دسترسی: همه. بدنه: `{ "refresh": "<jwt>" }` ← **200:** `{ "access": "<jwt>" }`. refresh باطل‌شده یا منقضی: **401**.

### POST `/api/auth/logout/`

دسترسی: کاربر واردشده (هدر access لازم است). بدنه: `{ "refresh": "<jwt>" }` ← **204** و refresh باطل می‌شود. refresh نامعتبر: **400** با `errors.refresh`.

### POST `/api/auth/change-password/`

دسترسی: کاربر واردشده.
```json
{ "old_password": "...", "new_password": "..." }
```
**204** در صورت موفقیت. رمز فعلی اشتباه: **400** با `errors.old_password`. بعد از تغییر رمز همه‌ی refreshهای قبلی باطل می‌شوند؛ access فعلی تا انقضای خودش (حداکثر ۳۰ دقیقه) معتبر می‌ماند.

### GET `/api/auth/me/`

دسترسی: کاربر واردشده.
```json
{
  "id": 7, "username": "ali", "email": "ali@example.com", "role": "user",
  "subscriptions": [
    { "id": 7, "plan": { "id": 1, "name": "طرح ماهانه" }, "status": "active",
      "start_date": "2026-12-01T00:00:00Z", "end_date": "2026-12-31T00:00:00Z" }
  ]
}
```
`subscriptions` فقط اشتراک‌های خود کاربر را دارد، تازه‌ترین اول (`created_at` نزولی، سپس `id` نزولی)، حداکثر ۱۰ مورد. `status` وضعیت مؤثر است. کاربر بدون اشتراک، آرایه‌ی خالی می‌گیرد.

---

## منابع (`/api/resources/`)

### وضعیت‌ها و سیاست‌های دسترسی

| `status` | معنی |
|---|---|
| `draft` | پیش‌نویس |
| `published` | منتشرشده |
| `archived` | بایگانی‌شده |

| `access_policy` | معنی |
|---|---|
| `public` | عمومی |
| `registered` | کاربران ثبت‌نام‌شده |
| `subscription` | طرح اشتراک |
| `restricted` | اختصاصی |
| `confidential` | محرمانه |

چرخه‌ی وضعیت: `draft → published ⇄ archived` (منبع بایگانی‌شده دوباره قابل انتشار است). حذف، حذف نرم است و منبع حذف‌شده برای هیچ‌کس، حتی مدیر، در API دیده نمی‌شود.

### قوانین دیده‌شدن و دسترسی

**دیده‌شدن** (آیا منبع در فهرست/جزئیات می‌آید؟):

| کاربر | قانون |
|---|---|
| مدیریتی | همه‌ی منابع حذف‌نشده، در هر وضعیتی (پیش‌نویس و بایگانی هم) |
| بقیه | فقط منابع `published` که طبق جدول زیر برایشان دیده شود؛ منبع `published` بدون سیاست دسترسی برای آن‌ها نامرئی است |

| سیاست | ناشناس | کاربر واردشده |
|---|---|---|
| `public` | می‌بیند | می‌بیند |
| `registered` | نمی‌بیند | می‌بیند |
| `subscription` | نمی‌بیند | می‌بیند (حتی بدون اشتراک) |
| `restricted` / `confidential` | نمی‌بیند | فقط با «مجوز اختصاصی» روی خود منبع یا یکی از دسته‌هایش (هر نوع عملیات) |

**مجوز عملیات** (فیلد `permissions` در جزئیات):

| عملیات | قانون |
|---|---|
| `preview` | فعلاً برای همه `false` است (اسپرینت ۱) |
| `read` / `download` | مدیریتی: همیشه `true`. بقیه: `true` اگر مجوز اختصاصیِ همان عملیات داشته باشند؛ یا سیاست `public` باشد؛ یا سیاست `registered` باشد و کاربر واردشده باشد؛ یا سیاست `subscription` باشد و کاربر اشتراک فعالی داشته باشد که منبع یا یکی از دسته‌هایش را پوشش بدهد |

جزئیات قوانین:
- **اشتراک فعال** یعنی: وضعیت `active`، `start_date ≤ الان < end_date`، و طرح `is_active`. دسته‌ها دقیقاً مقایسه می‌شوند (دسته‌ی والد، فرزندانش را پوشش نمی‌دهد).
- **مجوز اختصاصی معتبر** یعنی: لغونشده (`revoked_at` خالی)، داخل بازه‌ی `valid_from`/`valid_until`، و برای خود کاربر یا یکی از گروه‌هایش.
- مجوز اختصاصی با عملیات `view_info` یا `preview` منبع محدود را فقط **قابل‌دیدن** می‌کند؛ `read` و `download` همچنان `false` می‌ماند.
- `access_status`: اگر `read` و `download` هر دو مجاز باشند `full`، اگر فقط یکی `partial`، وگرنه `none`.

### GET `/api/resources/`

فهرست منابع. دسترسی: همه (ناشناس هم)؛ خروجی طبق قوانین بالا فیلتر می‌شود.

| پارامتر | توضیح |
|---|---|
| `search` | جستجو در عنوان و نام نویسنده |
| `category` | شناسه‌ی دسته؛ قابل تکرار (`?category=1&category=2`)؛ منابعی که حداقل یکی از دسته‌ها را داشته باشند؛ غیرعدد ← 400 |
| `language` | مثلاً `fa` |
| `file_type` | `pdf` یا `epub` |
| `page` | شماره‌ی صفحه (خارج از محدوده ← 404) |
| `page_size` | پیش‌فرض ۱۰، حداکثر ۵۰ |

فیلترهای مختلف با «و» ترکیب می‌شوند. مرتب‌سازی ثابت است: جدیدترین اول.

**200:**
```json
{
  "count": 25,
  "page": 1,
  "page_size": 10,
  "total_pages": 3,
  "next": "/api/resources/?page=2&page_size=10",
  "previous": null,
  "results": [
    {
      "id": "3f2c0a52-9d1e-4b86-8a6b-0d7c1c2f9e11",
      "title": "بوف کور",
      "authors": [{ "id": 1, "name": "صادق هدایت" }],
      "publication_year": 1315,
      "calendar": "shamsi",
      "language": "fa",
      "categories": [{ "id": 3, "name": "رمان" }],
      "file_type": "pdf",
      "access_status": "full",
      "status": "published",
      "access_policy": "public"
    }
  ]
}
```
`file_type` نوع فایل جاری است و اگر فایلی نباشد `null`. لینک‌های `next` و `previous` نسبی‌اند.

### GET `/api/resources/{id}/`

جزئیات (`id` از نوع UUID). دسترسی: همه، با همان قوانین دیده‌شدن (منبع نادیدنی ← **404**). همان فیلدهای فهرست، به‌علاوه:

| فیلد | توضیح |
|---|---|
| `publisher`, `description`, `keywords`, `isbn` | اطلاعات کتاب‌شناختی |
| `permissions` | `{ "preview": false, "read": true, "download": false }` برای کاربر فعلی |
| `files` | فقط فایل‌های جاری: `id` (شناسه‌ی فایل)، `original_name`, `file_type`, `size`, `processing_status` (فعلاً همیشه `ready`) |
| `created_at`, `updated_at` | زمان سرور |

### POST `/api/resources/`

ساخت منبع (همیشه `draft`). دسترسی: مدیریتی.

| فیلد | الزامی | قواعد |
|---|---|---|
| `title` | بله | حداکثر ۵۰۰ نویسه |
| `author_ids` | خیر | فهرست شناسه‌ی نویسنده‌ها؛ شناسه‌ی ناموجود ← 400 |
| `category_ids` | خیر | فهرست شناسه‌ی دسته‌ها؛ شناسه‌ی ناموجود ← 400 |
| `publisher`, `description`, `keywords`, `isbn`, `language` | خیر | متن |
| `publication_year` | خیر | عدد بین ۱ تا ۲۲۰۰ |
| `calendar` | اگر سال داده شده | `shamsi` یا `gregorian` |
| `access_policy` | خیر (برای انتشار الزامی) | یکی از مقادیر جدول بالا |

`status` و `is_deleted` و `created_by` را سرور تعیین می‌کند و اگر ارسال شوند نادیده گرفته می‌شوند.

**201:** همان خروجی جزئیات. **401** بدون ورود، **403** برای کاربر عادی، **400** برای داده‌ی نامعتبر.

### PATCH `/api/resources/{id}/`

ویرایش جزئی با همان فیلدهای بالا (همه اختیاری). دسترسی: مدیریتی. **200:** جزئیات. فقط فیلدهای ارسال‌شده عوض می‌شوند؛ `author_ids` و `category_ids` اگر بیایند جایگزین کل فهرست قبلی می‌شوند. منبع حذف‌شده ← 404. تغییر `access_policy` در سابقه ثبت می‌شود. `PUT` پشتیبانی نمی‌شود (**405**).

### DELETE `/api/resources/{id}/`

حذف نرم. دسترسی: **فقط admin**. **204**.

### POST `/api/resources/{id}/publish/`

انتشار. دسترسی: مدیریتی. بدون بدنه.

شرط‌ها: عنوان غیرخالی، حداقل یک فایل جاری، سیاست دسترسی معتبر. منبع `draft` یا `archived` منتشر می‌شود. اگر از قبل منتشرشده باشد، بدون تغییر **200** برمی‌گردد.

**200:** جزئیات منبع. **400** با کلید فیلدهای ناقص:
```json
{
  "code": "validation_error",
  "message": "ورودی نامعتبر است.",
  "errors": {
    "file": ["برای انتشار، یک فایل جاری لازم است."],
    "access_policy": ["سیاست دسترسی معتبر الزامی است."]
  }
}
```

### POST `/api/resources/{id}/archive/`

بایگانی. دسترسی: مدیریتی. فقط منبع `published` را می‌شود بایگانی کرد؛ در غیر این صورت **400** با `errors.non_field_errors`. **200:** جزئیات.

### POST `/api/resources/{resource_id}/files/`

آپلود فایل منبع. دسترسی: مدیریتی. قالب درخواست: `multipart/form-data` با فیلد `file`.

```bash
curl -X POST http://127.0.0.1:8000/api/resources/<id>/files/ \
  -H "Authorization: Bearer <access>" -F "file=@book.pdf"
```

**201:**
```json
{ "id": 12, "original_name": "book.pdf", "file_type": "pdf", "size": 183204, "processing_status": "ready" }
```

| وضعیت | مورد |
|---|---|
| 400 | فیلد `file` ارسال نشده (`errors.file`) |
| 401 / 403 | بدون ورود / نقش کافی نیست |
| 404 | منبع وجود ندارد یا حذف شده است |
| 409 | محتوای همین فایل (sha256) قبلاً در یکی از منابع ثبت شده؛ `existing_resource_id` شناسه‌ی آن منبع است |
| 413 | حجم فایل بیشتر از سقف؛ `max_size_bytes` سقف را بر حسب بایت می‌دهد |
| 415 | نوع فایل غیرمجاز (فقط pdf و epub) |

نکته‌ها:
- نوع فایل (`file_type`) را سرور از روی محتوا تعیین می‌کند (نه فقط پسوند)؛ سقف حجم از `MAX_RESOURCE_FILE_SIZE` است (پیش‌فرض ۵۰ مگابایت).
- اگر منبع از قبل فایلی با همان نوع داشته باشد، نسخه‌ی جدید «جاری» می‌شود و نسخه‌ی قبلی (غیرجاری) نگه داشته می‌شود.
- آپلود، وضعیت منبع را عوض نمی‌کند و در سابقه ثبت نمی‌شود.

### دریافت فایل

مطالعه و دانلود دو عملیات جدا هستند و هرکدام مجوز مستقل دارد (طبق `permissions` جزئیات منبع). فایل خصوصی آدرس عمومی یا دائمی ندارد و هر درخواست مجوز را دوباره بررسی می‌کند.

| متد | آدرس | مجوز لازم | پاسخ موفق |
|---|---|---|---|
| GET | `/api/resources/{id}/read/` | `read` | 200 باینری، `Content-Disposition: inline` |
| GET | `/api/resources/{id}/download/` | `download` | 200 باینری، `Content-Disposition: attachment` |
| GET | `/api/resources/{id}/preview/` | `preview` | در اسپرینت ۱ همیشه ممنوع: 403 `forbidden` |

**انتخاب فایل:**
- پارامتر اختیاری `?file=<id>`: همان `files[].id` در جزئیات منبع.
- بدون آن، فایل با کمترین `id` از فایل‌های منبع داده می‌شود؛ همیشه نسخه‌ی جاری.
- مقدار غیرعددی: 400 `validation_error`. شناسه‌ی ناموجود یا متعلق به منبع دیگر: 404 `not_found`.

**مهمان و توکن:** هدر `Authorization` اختیاری است و بدون آن درخواست مثل مهمان بررسی می‌شود؛ منبع عمومی و منتشرشده را مهمان هم با `read` و `download` می‌گیرد. هدر نامعتبر یا منقضی همیشه 401 است، حتی برای منبع عمومی.

**ترتیب بررسی:**
1. توکن نامعتبر، منقضی یا حساب غیرفعال: **401** `unauthorized` (نبودن هدر خطا نیست).
2. کاربر یا مهمان حتی اجازه‌ی دیدن اطلاعات منبع را ندارد: **404** `not_found`، تا وجود منبع فاش نشود.
3. اطلاعات منبع را می‌بیند ولی مجوز همان عملیات را ندارد (از جمله `preview`): **403** `forbidden`.
4. منبع فایلی ندارد: **404** `not_found`.

**هدرهای پاسخ:** `Content-Type` (`application/pdf` یا `application/epub+zip`)، `Content-Disposition` با نام فایل اصلی (در `CORS_EXPOSE_HEADERS`)، `Cache-Control: private, no-store`، `X-Content-Type-Options: nosniff`.

نکات سمت فرانت (blob، خواندن بدنه‌ی خطا و …) در `api-contract.md` است.

---

## دسته‌ها و نویسنده‌ها

هر دو عمومی‌اند (بدون نیاز به ورود)، فقط `GET` دارند و خروجی آرایه‌ی ساده است، بدون صفحه‌بندی.

### GET `/api/categories/`

همه‌ی دسته‌ها، مرتب بر اساس نام.
```json
[
  { "id": 1, "name": "ادبیات", "parent": null },
  { "id": 3, "name": "رمان", "parent": 1 }
]
```

### GET `/api/authors/?search=`

جستجوی نویسنده برای فرم منبع؛ جستجو در نام (شامل بودن، بدون حساسیت به حروف بزرگ و کوچک)، مرتب بر اساس نام، حداکثر ۲۰ مورد.
```json
[ { "id": 1, "name": "صادق هدایت" } ]
```

---

## طرح‌ها و اشتراک‌ها (`/api/plans/` و `/api/subscriptions/`)

همه‌ی این endpointها فقط برای `admin` هستند: مهمان **401** و `librarian`/`user` **403** می‌گیرد. همه‌ی فهرست‌ها صفحه‌بندی استاندارد دارند (`count`، `page`، `page_size`، `total_pages`، `next`، `previous`، `results`).

> `status` در همه‌ی پاسخ‌ها **مؤثر** است: اشتراکی که `end_date <= اکنون` دارد `expired` است و اشتراک لغوشده همیشه `cancelled` می‌ماند. این محاسبه فقط هنگام خواندن انجام می‌شود و رکورد را در پایگاه داده تغییر نمی‌دهد.

### GET `/api/plans/?is_active=`

فهرست طرح‌ها، مرتب بر اساس `id` نزولی (جدیدترین اول). `is_active` فقط `true` یا `false` می‌پذیرد؛ مقدار دیگر **400** زیر `is_active`.
```json
{
  "id": 1, "name": "طرح ماهانه", "duration_days": 30, "description": "",
  "is_active": true,
  "categories": [ { "id": 2, "name": "کامپیوتر" } ],
  "resources": [ { "id": "3f1c0a52-7b1e-4c1d-9a55-2b6f0e1d9c11", "title": "Introduction to Algorithms" } ]
}
```
> مدل `Plan` فیلد `created_at` ندارد، پس پاسخ طرح این فیلد را برنمی‌گرداند (تفاوت با نمونه‌ی قرارداد ۲.۰).

### POST `/api/plans/`

```json
{ "name": "طرح ماهانه", "duration_days": 30, "description": "", "is_active": true, "category_ids": [2], "resource_ids": [] }
```
**201** با بدنه‌ی طرح. `name` یکتاست و `duration_days` باید مثبت باشد؛ خطا زیر همان کلید با **400** برمی‌گردد. عملیات با `plan.create` در `ActivityLog` ثبت می‌شود.

### PATCH `/api/plans/{id}/`

همان بدنه، همه‌ی فیلدها اختیاری. **200** با بدنه‌ی طرح و ثبت `plan.update` در `ActivityLog`. `PUT` و `DELETE` مجاز نیستند (**405**). تغییر `duration_days` روی `end_date` اشتراک‌های موجود اثر ندارد.

### GET `/api/subscriptions/?user=&plan=&status=`

فهرست اشتراک‌ها، مرتب بر اساس `created_at` نزولی و سپس `id` نزولی.
- `user` و `plan`: شناسه‌ی عددی؛ مقدار غیرعددی **400** زیر همان کلید.
- `status`: `active`، `expired` یا `cancelled` (مؤثر)؛ مقدار دیگر **400** زیر `status`.
```json
{
  "id": 7,
  "user": { "id": 12, "username": "demo_subscriber" },
  "plan": { "id": 1, "name": "طرح ماهانه" },
  "status": "active",
  "start_date": "2026-12-01T00:00:00Z",
  "end_date": "2026-12-31T00:00:00Z",
  "created_at": "2026-12-01T00:00:00Z"
}
```

### POST `/api/subscriptions/`

فعال‌سازی دستی. بدنه: `{ "user_id": 12, "plan_id": 1, "request_id": "uuid" }`
- شروع = اکنون، پایان = شروع + `duration_days` ← **201**.
- اگر همان کاربر و طرح اشتراکی با وضعیت ذخیره‌شده‌ی `active` داشته باشد (حتی اگر از نظر زمان منقضی شده باشد) ← **409** `already_exists` با `subscription_id`.
- طرح غیرفعال ← **400** زیر `plan_id`؛ کاربر غیرفعال ← **400** زیر `user_id`.
- تکرار همان `request_id` برای همان کاربر و طرح، دوباره فعال‌سازی نمی‌کند و **200** با همان اشتراک برمی‌گرداند. همان `request_id` برای کاربر یا طرح دیگر ← **409** `already_exists` با `request_id`.
- عملیات با `subscription.activate` ثبت می‌شود (شکست‌ها با `result=failure`). اگر بدنه نامعتبر باشد (مثلاً طرح غیرفعال یا `request_id` نامعتبر)، پاسخ **400** است و شکست با نام فیلدهای نامعتبر در `note` ثبت می‌شود، بدون مقدار ورودی.

### POST `/api/subscriptions/{id}/renew/`

بدنه: `{ "request_id": "uuid" }` (اجباری؛ نامعتبر ← **400** زیر `request_id`) ← **200** با اشتراک.
- فعال (`end_date` در آینده): `end_date` جدید = `end_date` فعلی + `duration_days`.
- منقضی: `start_date` = اکنون و `end_date` = اکنون + `duration_days`، دوباره `active`.
- لغوشده: **400** با `non_field_errors`: «اشتراک لغوشده را نمی‌شود تمدید کرد؛ اشتراک جدید فعال کنید.»
- تکرار همان `request_id` برای همان اشتراک، دوباره تمدید نمی‌کند و **200** با وضعیت فعلی برمی‌گرداند. همان `request_id` برای اشتراک دیگر ← **409** `already_exists` با `request_id`.
- اشتراک ناموجود ← **404**. عملیات با `subscription.renew` ثبت می‌شود.

### POST `/api/subscriptions/{id}/cancel/`

بدون بدنه ← **200** با اشتراک. `status` می‌شود `cancelled` و از درخواست بعدی اثری می‌گذارد؛ لغو دوباره بدون تغییر **200** می‌دهد. اشتراک ناموجود ← **404**. عملیات با `subscription.cancel` ثبت می‌شود.

هم‌زمانی: فعال‌سازی و تمدید در `transaction.atomic` و با `select_for_update` انجام می‌شوند و `request_id` در `SubscriptionOperation` یکتاست، پس دو درخواست هم‌زمان داده‌ی تکراری یا تمدید دوبل نمی‌سازند.

---

## کاربران و نقش‌ها (`/api/users/`)

همه‌ی endpointها فقط برای `admin` هستند: مهمان **401** و `librarian`/`user` **403** می‌گیرد. فهرست صفحه‌بندی استاندارد دارد و مرتب بر اساس `date_joined` نزولی و سپس `id` نزولی است. `PUT` و `DELETE` مجاز نیستند (**405**).
```json
{ "id": 12, "username": "demo_user", "email": "user@example.com", "role": "user",
  "is_active": true, "date_joined": "2026-12-01T10:00:00Z", "last_login": null }
```
`role` برای superuser همیشه `admin` است. رمز در هیچ پاسخ و سابقه‌ای نمی‌آید.

### GET `/api/users/?search=&role=&is_active=`
`search` روی نام کاربری و ایمیل (بخشی از متن، بدون حساسیت به حروف) است. `role` یکی از `admin`، `librarian`، `user` و `is_active` فقط `true` یا `false` است؛ مقدار دیگر **400** زیر همان کلید می‌دهد.

### POST `/api/users/`
بدنه: `{ "username", "email", "password", "role" }` ← **201**. `role` فقط `librarian` یا `user` است (پیش‌فرض `user`)؛ ساخت مدیر از این مسیر ممکن نیست و **400** زیر `role` می‌دهد. نام کاربری حداقل ۳ نویسه و یکتا، ایمیل یکتا (بدون حساسیت به حروف)، و رمز با اطلاعات کاربر (نام کاربری و ایمیل) سنجیده می‌شود. خطاها زیر کلید همان فیلد هستند. ساخت و شکست‌های آن با `user.create` ثبت می‌شوند؛ برای شکست فقط نام فیلدها در `note` می‌آید.

### PATCH `/api/users/{id}/`
بدنه: `{ "role": "librarian" | "user", "is_active": true | false }`، حداقل یکی (وگرنه **400** با `non_field_errors`) ← **200** با کاربر.
- ارتقا به `admin` از این مسیر ممکن نیست (**400** زیر `role`). مدیر را می‌شود به `librarian` یا `user` تنزل داد.
- مدیر نمی‌تواند نقش یا `is_active` خودش را تغییر دهد (**400** با `non_field_errors`).
- حساب superuser از این مسیر قابل تغییر نیست (**400** با `non_field_errors`).
- تنزل یا غیرفعال‌کردن آخرین مدیر فعال ← **409** `last_admin` (حفاظی است؛ چون مدیر خودش را تغییر نمی‌دهد عملاً با API پیش نمی‌آید).
- با تغییر نقش یا غیرفعال‌کردن، همه‌ی refreshهای آن کاربر باطل می‌شوند. حساب غیرفعال با access معتبر هم **401** می‌گیرد و نقش جدید از درخواست بعدی اعمال می‌شود.
- مقدار بدون تغییر، بی‌اثر و بدون سابقه است. کاربر ناموجود ← **404**.
- سابقه: `user.change_role` (با `note` به شکل `قبلی → جدید`)، `user.deactivate` و `user.activate`؛ تلاش‌های ردشده هم با `result=failure` و بدون مقدار ورودی ثبت می‌شوند.

---

## مجوز اختصاصی (`/api/grants/`)

همه‌ی endpointها فقط برای `admin` هستند: مهمان **401** و `librarian`/`user` **403** می‌گیرد. فهرست صفحه‌بندی استاندارد دارد و مرتب بر اساس `created_at` نزولی و سپس `id` نزولی است. `PUT`، `PATCH` و `DELETE` مجاز نیستند (**405**).

`state` یکی از `active`، `scheduled` (`valid_from` در آینده)، `expired` (`valid_until <= اکنون`) و `revoked` است و هنگام خواندن محاسبه می‌شود. `preview` ذخیره می‌شود ولی در این نسخه اثری ندارد. گروه‌ها فقط در پنل Django ساخته می‌شوند.

### GET `/api/grants/?user=&group=&resource=&category=&operation=&state=`

`user`، `group` و `category` شناسه‌ی عددی، `resource` شناسه‌ی UUID، `operation` یکی از `view_info`، `preview`، `read`، `download` و `state` یکی از چهار وضعیت بالا است. مقدار نامعتبر **400** زیر همان کلید می‌دهد.
```json
{
  "id": 3,
  "grantee": { "type": "user", "id": 12, "name": "demo_researcher" },
  "target": { "type": "resource", "id": "3f1c0a52-7b1e-4c1d-9a55-2b6f0e1d9c11", "name": "عنوان منبع" },
  "operation": "read",
  "valid_from": null, "valid_until": "2027-01-30T00:00:00Z", "revoked_at": null,
  "state": "active",
  "granted_by": { "id": 1, "username": "admin_demo" },
  "created_at": "2026-12-12T10:30:00Z"
}
```

### POST `/api/grants/`

بدنه: `{ "user_id" | "group_id", "resource_id" | "category_id", "operation", "valid_from", "valid_until" }` ← **201** با بدنه‌ی مجوز.
- دقیقاً یکی از `user_id` و `group_id`، و دقیقاً یکی از `resource_id` و `category_id`؛ وگرنه **400** با `non_field_errors`.
- منبع حذف‌شده یا شناسه ناموجود ← **400** زیر همان کلید.
- `valid_until` باید در آینده و بعد از `valid_from` باشد؛ وگرنه **400** زیر `valid_until`.
- مجوز لغونشده‌ی یکسان (همان گیرنده، هدف و عملیات، حتی اگر منقضی شده باشد) ← **409** `already_exists` با `grant_id` (رشته). ابتدا باید لغو شود.
- ساخت و شکست‌های آن با `grant.create` ثبت می‌شوند؛ برای شکست فقط نام فیلدها در `note` می‌آید.

### POST `/api/grants/{id}/revoke/`

بدون بدنه ← **200** با مجوز. `revoked_at` پر می‌شود و رکورد پاک نمی‌شود. اثر لغو از درخواست بعدی است (مجوزها در هر درخواست از پایگاه داده خوانده می‌شوند). لغوی که قبلاً لغو شده بدون تغییر **200** می‌دهد. مجوز ناموجود ← **404**. عملیات با `grant.revoke` ثبت می‌شود.

---

## سابقه‌ی عملیات (`ActivityLog`)

سابقه در پایگاه داده نگه‌داری می‌شود و فقط مدیر می‌تواند آن را با `GET /api/activity/` بخواند (پایین). رمز، توکن و متن فایل‌های محرمانه هرگز ثبت نمی‌شود.

| `action` | چه زمانی | نتیجه |
|---|---|---|
| `resource.update_policy` | `PATCH` که `access_policy` را عوض کند | موفق؛ `note` به شکل «قبلی → جدید» |
| `resource.publish` | درخواست انتشار | موفق یا ناموفق (با فهرست فیلدهای ناقص در `note`) |
| `resource.archive` | درخواست بایگانی | موفق یا ناموفق |
| `resource.delete` | حذف منبع | موفق |
| `plan.create` | ساخت طرح | موفق |
| `plan.update` | ویرایش طرح (`PATCH`) | موفق |
| `subscription.activate` | فعال‌سازی اشتراک | موفق یا ناموفق |
| `subscription.renew` | تمدید اشتراک | موفق یا ناموفق |
| `subscription.cancel` | لغو اشتراک | موفق |
| `grant.create` | ساخت مجوز اختصاصی | موفق یا ناموفق |
| `grant.revoke` | لغو مجوز اختصاصی | موفق |
| `user.create` | ساخت کاربر | موفق یا ناموفق |
| `user.change_role` | تغییر نقش | موفق یا ناموفق |
| `user.deactivate` | غیرفعال‌کردن حساب | موفق یا ناموفق |
| `user.activate` | فعال‌کردن حساب | موفق یا ناموفق |

ساخت منبع، ویرایش‌های دیگر، آپلود فایل و ورود/خروج ثبت نمی‌شوند. فیلدهای هر رکورد: `actor`، `action`، `target_type`، `target_id`، `result`، `note` (حداکثر ۵۰۰ نویسه) و `created_at` (زمان سرور).

### GET `/api/activity/?actor=&action=&result=&target_type=&target_id=&from=&to=`

فقط `admin`: مهمان **401** و `librarian`/`user` **403** می‌گیرد. فقط خواندنی است: `POST`، `PUT`، `PATCH` و `DELETE` روی فهرست **405** می‌دهند و مسیر جزئیات وجود ندارد (**404**). تازه‌ترین اول (`created_at` نزولی و سپس `id` نزولی) با صفحه‌بندی استاندارد.
```json
{ "id": 41, "created_at": "2026-12-09T10:30:00Z", "actor": { "id": 1, "username": "admin_demo" },
  "action": "resource.publish", "target_type": "resource", "target_id": "uuid",
  "result": "success", "note": "" }
```
`actor` برای رکورد سیستمی یا عامل حذف‌شده `null` است.
- `actor`: شناسه‌ی عددی عامل.
- `action`: نام کامل (`resource.publish`) یا پیشوند با نقطه (`resource.` یعنی همه‌ی عملیات منبع). فقط حروف کوچک لاتین، ارقام، `_` و `.`.
- `result`: `success` یا `failure`.
- `target_type` (حداکثر ۵۰ نویسه) و `target_id` (حداکثر ۶۴ نویسه): تطبیق دقیق.
- `from` و `to`: تاریخ (`2026-12-09`) یا زمان ISO (`2026-12-09T10:30:00Z`)، هر دو شامل. `to` بدون ساعت یعنی تا پایان همان روز و زمان بدون منطقه‌ی زمانی UTC حساب می‌شود. اگر `+03:30` می‌نویسید `+` را کدگذاری کنید (`%2B`) یا از `Z` استفاده کنید.
- `to` قبل از `from` ← **400** زیر کلید `to`. هر مقدار نامعتبر **400** زیر همان کلید می‌دهد.
- فیلترهای مختلف با «و» ترکیب می‌شوند. `note` هرگز رمز، توکن یا متن فایل محرمانه ندارد.

## مدل‌های بدون endpoint

`SubscriptionOperation`، `UsageEvent`، `FileText` و `Tag` در پایگاه داده و پنل ادمین وجود دارند و در `urls.py` مسیری برایشان تعریف نشده است. `Plan` و `Subscription` endpoint دارند (بخش طرح‌ها و اشتراک‌ها) و اثر اشتراک را از `access_status` و `permissions` منابع هم می‌شود دید. `AccessGrant` endpoint دارد (بخش مجوز اختصاصی).

---

## داده‌ی نمونه

دستورها از داخل پوشه‌ی `backend/` و با فعال‌بودن venv اجرا می‌شوند:

```bash
cd backend
python manage.py seed_demo            # ساخت / به‌روزرسانی (چندبار اجرا امن است)
python manage.py seed_demo --reset    # پاک‌سازی داده‌ی seed و ساخت دوباره
python manage.py seed_demo --password SECRET
```

اجرا با `DEBUG=False` فقط با `--force` ممکن است. اجرای دوباره، منابع seed را به حالت اولیه برمی‌گرداند (مثلاً پیش‌نویسی که منتشر کرده‌اید دوباره پیش‌نویس می‌شود)؛ برای تکرار تست انتشار مفید است. فایل‌های واقعیِ آپلودشده روی منابع seed حفظ می‌شوند.تاریخ اشتراک‌های seed هم در هر اجرا نسبت به زمان فعلی تازه می‌شود، پس برای برگرداندن دمو به حالت درست نیازی به `--reset` نیست.

> `--reset` کاربران و منابع seed را حذف می‌کند؛ فقط روی دیتابیس توسعه اجرا شود.

| نام کاربری | نقش | کاربرد در تست |
|---|---|---|
| `admin_demo` | admin | همه‌ی عملیات، از جمله حذف |
| `librarian_demo` | librarian | ساخت، ویرایش، انتشار، بایگانی، آپلود |
| `user_demo` | user | اشتراک منقضی و مجوز لغوشده |
| `subscriber_demo` | user | اشتراک فعال «طرح ماهانه» و عضو یک گروه دارای مجوز |
| `restricted_demo` | user | مجوزهای اختصاصی روی منابع محدود |

رمز پیش‌فرض: `Demo@12345`.

### منابع نمونه

| عنوان | وضعیت | سیاست |
|---|---|---|
| بوف کور، شاهنامه | published | public |
| دیوان حافظ | published | registered |
| Introduction to Algorithms (دسته‌ی کامپیوتر) | published | subscription |
| مبانی ریاضی گسسته (دسته‌ی ریاضی) | published | subscription |
| تاریخ بیهقی (دسته‌ی تاریخ) | published | restricted |
| نسخه خطی نایاب | published | restricted |
| گزارش داخلی کتابخانه | published | confidential |
| پیش‌نویس ناقص (بدون فایل و سیاست) | draft | — |
| پیش‌نویس آماده‌ی انتشار | draft | public |
| منبع بایگانی‌شده | archived | public |
| منبع حذف‌شده | حذف نرم | — |

### نتیجه‌ی مورد انتظار در فهرست

| کاربر | تعداد منبع قابل‌دیدن | نکته‌ها |
|---|---|---|
| ناشناس | ۲ | بوف کور و شاهنامه، هر دو `full` |
| `user_demo` | ۵ | اشتراکش منقضی است ← Introduction و ریاضی `none`؛ مجوز لغوشده اثر ندارد ← «تاریخ بیهقی» دیده نمی‌شود |
| `subscriber_demo` | ۶ | Introduction: `full` (طرح ماهانه دسته‌ی کامپیوتر را پوشش می‌دهد)؛ ریاضی: `none` (طرح ماهانه ریاضی را پوشش نمی‌دهد)؛ «تاریخ بیهقی» دیده می‌شود (مجوز گروهی `preview` روی دسته‌ی تاریخ) ولی `none` |
| `restricted_demo` | ۷ | «تاریخ بیهقی»: `full`؛ «نسخه خطی نایاب»: `partial` (فقط read)؛ اشتراکش لغو شده ← هر دو منبع `subscription` (Introduction و «مبانی ریاضی گسسته») دیده می‌شوند ولی `none` هستند |
| `librarian_demo` / `admin_demo` | ۱۱ | همه‌ی منابع حذف‌نشده، از جمله پیش‌نویس‌ها و بایگانی؛ همه `full`. برای دیدن همه در یک صفحه `page_size=50` بدهید |

«گزارش داخلی کتابخانه» (محرمانه، بدون مجوز) فقط برای مدیریتی دیده می‌شود.

### سناریوهای آماده‌ی تست

- انتشار «پیش‌نویس ناقص» ← `400` با خطای `file` و `access_policy`
- انتشار «پیش‌نویس آماده‌ی انتشار» ← `200`
- آپلود دوباره‌ی یکی از فایل‌های seed ← `409` با `existing_resource_id`
- بایگانی یک پیش‌نویس ← `400`؛ حذف با `librarian_demo` ← `403`، با `admin_demo` ← `204`
- مجوز گروهی `preview` برای `subscriber_demo` فقط «تاریخ بیهقی» را **قابل‌دیدن** می‌کند؛ `permissions.preview` طبق قرارداد اسپرینت ۱ همچنان `false` است و `access_status` برابر `none` می‌ماند. این رفتار عمدی است و باگ نیست.

### نمونه‌ی درخواست

```bash
# ورود
curl -X POST http://127.0.0.1:8000/api/auth/login/ \
  -H "Content-Type: application/json" \
  -d '{"username":"librarian_demo","password":"Demo@12345"}'

# ساخت منبع
curl -X POST http://127.0.0.1:8000/api/resources/ \
  -H "Authorization: Bearer <access>" -H "Content-Type: application/json" \
  -d '{"title":"کتاب تازه","publication_year":1403,"calendar":"shamsi","access_policy":"public"}'

# انتشار
curl -X POST http://127.0.0.1:8000/api/resources/<id>/publish/ \
  -H "Authorization: Bearer <access>"

# دانلود
curl -L -o book.pdf http://127.0.0.1:8000/api/resources/<id>/download/ \
  -H "Authorization: Bearer <access>"
```