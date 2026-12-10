# قرارداد API نسخه ۲.۰ (اسپرینت ۲)

آدرس پایه: `/api/` | فرمت: JSON (به‌جز آپلود فایل: `multipart/form-data`) | احراز هویت: هدر `Authorization: Bearer <access>`

> این سند **قرارداد بین فرانت و بک** است. جزئیات دقیق قوانین دیده‌شدن و دسترسی، سابقه‌ی عملیات و داده‌ی نمونه‌ی seed در [`api-reference.md`](api-reference.md) آمده است.

## تغییرات

### نسخه ۲.۰

- endpointهای مدیریت طرح، اشتراک، مجوز، کاربران و سابقه‌ی عملیات اضافه شد (بخش‌های ۱ تا ۴).
- `updated_at` در `PATCH /resources/{id}/` الزامی شد و ویرایش هم‌زمان با 409 `edit_conflict` رد می‌شود.
- جست‌وجوی گسترده در فراداده و (با `in_text=true`) متن استخراج‌شده؛ حداقل ۲ نویسه برای `search`، پیش‌فرض `ordering=relevance` و سقف نرخ درخواست.
- `GET /auth/me/` فیلد `subscriptions` را برمی‌گرداند.
- کدهای خطای `edit_conflict`، `already_exists`، `already_processing` و `last_admin` به جدول خطاها اضافه شدند.
- استخراج متن با `extraction_status` و رفتار آن در جست‌وجو و پنل مستند شد.

### نسخه ۱.۴

- چرخه‌ی انتشار (`publish`، `archive`، `DELETE`) دیگر «ساخته‌نشده» نیست و در بخش خودش تعریف شده است.
- بخش‌های دسته‌ها و نویسنده‌ها، ایجاد، ویرایش و آپلود از یادداشت‌های پایان سند به بخش‌های اصلی منتقل شدند.
- رفتار توکن نامعتبر روی endpointهای عمومی (۴۰۱) در بخش توکن‌ها مستند شد.
- کدهای `405` و صفحه‌ی خارج از محدوده (`404`) به جدول خطاها اضافه شد.
- قوانین دیده‌شدن منابع (پیش‌نویس، بایگانی، سیاست‌های دسترسی) خلاصه شد.
- `ActivityLog` برای `publish`، `archive`، `delete` و تغییر `access_policy` ثبت می‌شود.

## توکن‌ها

- `access`: اعتبار ۳۰ دقیقه
- `refresh`: اعتبار ۷ روز
- وقتی `access` منقضی شد (پاسخ 401)، فرانت از `/auth/refresh/` توکن جدید می‌گیرد. اگر refresh هم منقضی یا باطل بود، کاربر باید دوباره وارد شود.
- اگر هدر `Authorization` با توکن نامعتبر یا منقضی فرستاده شود، **حتی روی endpointهای عمومی هم** پاسخ `401` می‌آید. برای درخواست ناشناس (مهمان) هدر را اصلاً نفرستید.

### رفتار بعد از تغییر رمز

- همه‌ی refreshهای قبلی باطل می‌شوند و کاربر باید دوباره وارد شود.
- access فعلی تا زمان انقضا (حداکثر ۳۰ دقیقه) معتبر می‌ماند.
- فرانت بعد از موفقیت `change-password` باید توکن‌ها را پاک کند و کاربر را به صفحه‌ی ورود ببرد.

## فرمت خطا

```json
{
  "code": "validation_error",
  "message": "پیام فارسی",
  "errors": { "title": ["این فیلد الزامی است."] }
}
```

خطای غیرمرتبط با یک فیلد خاص زیر کلید `non_field_errors` می‌آید:

```json
{
  "code": "validation_error",
  "message": "ورودی نامعتبر است.",
  "errors": { "non_field_errors": ["نام کاربری یا رمز عبور اشتباه است."] }
}
```

متن پیام فیلدها ممکن است فارسی (پیام‌های خود پروژه) یا انگلیسی (اعتبارسنج‌های پیش‌فرض جنگو/DRF) باشد؛ فرانت نباید روی متن پیام شرط بگذارد و باید به `code` و کلید فیلد تکیه کند.

### کدهای خطا

| کد | HTTP | شرح |
|---|---|---|
| `validation_error` | 400 | ورودی نامعتبر |
| `unauthorized` | 401 | توکن نامعتبر یا منقضی |
| `forbidden` | 403 | نبود مجوز |
| `not_found` | 404 | یافت نشد (شامل منبعی که کاربر اجازه‌ی دیدنش را ندارد و صفحه‌ی خارج از محدوده) |
| `duplicate_file` | 409 | فایل تکراری |
| `edit_conflict` | 409 | منبع بعد از باز کردن فرم ویرایش شده است |
| `already_exists` | 409 | رکورد یکسان از قبل وجود دارد (اشتراک فعال یا مجوز یکسان) |
| `already_processing` | 409 | استخراج این فایل همین حالا در حال اجراست |
| `last_admin` | 409 | آخرین مدیر فعال را نمی‌شود تنزل داد یا غیرفعال کرد |
| `file_too_large` | 413 | فایل بزرگ‌تر از سقف مجاز |
| `unsupported_file_type` | 415 | نوع فایل پشتیبانی نمی‌شود (فقط PDF و EPUB) |
| `throttled` | 429 | تعداد درخواست بیش از حد |
| سایر (مثلاً `method_not_allowed`) | 405 و … | فقط `code` و `message` |

نمونه 429:
```json
{ "code": "throttled", "message": "تعداد درخواست‌ها زیاد است. کمی بعد تلاش کنید.", "retry_after": 30 }
```
`retry_after` بر حسب ثانیه است.

نمونه 413:
```json
{ "code": "file_too_large", "message": "حجم فایل از حد مجاز بیشتر است.", "max_size_bytes": 52428800 }
```

نمونه 415:
```json
{ "code": "unsupported_file_type", "message": "فقط فایل PDF و EPUB پذیرفته می‌شود." }
```

نمونه 409:
```json
{ "code": "duplicate_file", "message": "این فایل قبلاً در سامانه ثبت شده است.", "existing_resource_id": "3f1c0a52-7b1e-4c1d-9a55-2b6f0e1d9c11" }
```

## احراز هویت

| متد | آدرس | بدنه | پاسخ |
|---|---|---|---|
| POST | `/auth/register/` | `{username, email, password}` | 201 `{id, username, email, role}` |
| POST | `/auth/login/` | `{username, password}` | 200 `{access, refresh, user:{id, username, role}}` |
| POST | `/auth/refresh/` | `{refresh}` | 200 `{access}` |
| POST | `/auth/logout/` | `{refresh}` | 204 |
| POST | `/auth/change-password/` | `{old_password, new_password}` | 204 |
| GET | `/auth/me/` | — | 200 `{id, username, email, role, subscriptions}` (بخش ۱) |

نقش‌ها: `admin`، `librarian`، `user` (و مهمان). در این سند «کتابدار/مدیر» یعنی `librarian` یا `admin`.

قوانین ثبت‌نام: نام کاربری حداقل ۳ نویسه. رمز حداقل ۸ نویسه و رمز خیلی رایج، فقط‌عددی یا شبیه نام کاربری و ایمیل پذیرفته نمی‌شود. خطاها زیر کلید همان فیلد برمی‌گردند. نقش کاربر جدید همیشه `user` است.

نکته‌ها:
- ورود با نام کاربری یا رمز اشتباه، و همچنین حساب غیرفعال، **400** با `non_field_errors` برمی‌گرداند (نه 401).
- `refresh` باطل‌شده یا منقضی: 401.
- `logout` با refresh نامعتبر: 400 با کلید `refresh`. `change-password` با رمز فعلی اشتباه: 400 با کلید `old_password`.
- محدودیت نرخ: ورود ۵ در دقیقه، ثبت‌نام ۱۰ در ساعت (پاسخ 429).

## منابع

| متد | آدرس | دسترسی | شرح |
|---|---|---|---|
| GET | `/resources/` | همه | فهرست |
| GET | `/resources/{id}/` | همه (طبق قوانین دیده‌شدن) | جزئیات |
| POST | `/resources/` | کتابدار/مدیر | ایجاد (فقط `title` الزامی) |
| PATCH | `/resources/{id}/` | کتابدار/مدیر | ویرایش |
| DELETE | `/resources/{id}/` | مدیر | حذف منطقی |
| POST | `/resources/{id}/publish/` | کتابدار/مدیر | انتشار |
| POST | `/resources/{id}/archive/` | کتابدار/مدیر | بایگانی |
| POST | `/resources/{id}/files/` | کتابدار/مدیر | آپلود (`multipart`، فیلد `file`) |
| GET | `/resources/{id}/read/` | طبق `permissions.read` | مطالعه‌ی آنلاین |
| GET | `/resources/{id}/download/` | طبق `permissions.download` | دانلود |
| GET | `/resources/{id}/preview/` | — | در اسپرینت ۱ همیشه 403 |
| GET | `/categories/` | همه | فهرست دسته‌ها |
| GET | `/authors/` | همه | جستجوی نویسنده |

`id` منبع از نوع UUID است.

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

چرخه‌ی وضعیت: `draft → published ⇄ archived`. حذف، حذف منطقی است و منبع حذف‌شده برای هیچ‌کس، حتی مدیر، در API دیده نمی‌شود.

### قوانین دیده‌شدن (خلاصه)

- کتابدار/مدیر: همه‌ی منابع حذف‌نشده در هر وضعیتی.
- بقیه: فقط منابع `published` که طبق سیاست دسترسی برایشان قابل‌دیدن باشد؛ منبع نادیدنی در فهرست نمی‌آید و در جزئیات **404** می‌دهد.
- جدول کامل و استثناها: `api-reference.md`.

### پارامترهای فهرست

`?page=1&page_size=10&search=متن&category=<id>&language=fa&file_type=pdf`

- `page_size`: پیش‌فرض ۱۰، حداکثر ۵۰
- تعداد صفحات = `ceil(count / page_size)`
- مرتب‌سازی پیش‌فرض: بدون `search` جدیدترین اول (`-created_at`)، و با `search` بر اساس `relevance` (از ۲.۰). گزینه‌های `ordering` در بخش ۷ نسخه ۲.۰ آمده است.
- صفحه‌ی خارج از محدوده: 404 `not_found`
- `search`: در اسپرینت ۱ فقط روی عنوان و نام نویسنده (از ۲.۰ جست‌وجوی گسترده‌تر؛ بخش ۷ نسخه ۲.۰)
- `category`: می‌تواند چندبار تکرار شود (`category=1&category=2`). منابعی برمی‌گردند که **حداقل یکی** از این دسته‌ها را داشته باشند (رابطه‌ی «یا»). مقدار غیرعدد: 400. رابطه با فیلترهای دیگر مثل `language` همیشه «و» است.
- `file_type`: `pdf` یا `epub`

### نمونه پاسخ فهرست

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
      "id": "3f1c0a52-7b1e-4c1d-9a55-2b6f0e1d9c11",
      "title": "تاریخ معاصر ایران",
      "authors": [{ "id": 1, "name": "نام نویسنده" }],
      "publication_year": 1395,
      "calendar": "shamsi",
      "language": "fa",
      "categories": [{ "id": 2, "name": "تاریخ" }],
      "file_type": "pdf",
      "status": "published",
      "access_policy": "public",
      "access_status": "full"
    }
  ]
}
```

لینک‌های `next` و `previous` نسبی‌اند. `file_type` نوع فایل جاری است و برای منبع بدون فایل `null` است.

### مقادیر `access_status` (برای هر آیتم)

| مقدار | معنی |
|---|---|
| `full` | هر دو `read` و `download` مجاز است |
| `partial` | فقط یکی از `read` یا `download` مجاز است |
| `none` | هیچ‌کدام مجاز نیست و فقط اطلاعات اولیه دیده می‌شود |

`preview` در محاسبه‌ی `access_status` نقشی ندارد و در اسپرینت ۱ همیشه `false` است.

### نمونه پاسخ جزئیات `GET /resources/{id}/`

```json
{
  "id": "3f1c0a52-7b1e-4c1d-9a55-2b6f0e1d9c11",
  "title": "تاریخ معاصر ایران",
  "authors": [{ "id": 1, "name": "نام نویسنده" }],
  "publisher": "نام ناشر",
  "publication_year": 1395,
  "calendar": "shamsi",
  "language": "fa",
  "categories": [{ "id": 2, "name": "تاریخ" }],
  "keywords": "تاریخ، ایران، معاصر",
  "description": "خلاصه محتوا",
  "isbn": "",
  "status": "published",
  "access_policy": "public",
  "access_status": "full",
  "permissions": { "preview": false, "read": true, "download": true },
  "files": [
    {
      "id": 5,
      "original_name": "book.pdf",
      "file_type": "pdf",
      "size": 1048576,
      "processing_status": "ready"
    }
  ],
  "created_at": "2026-11-20T10:30:00Z",
  "updated_at": "2026-11-20T10:30:00Z"
}
```

`files` فقط فایل‌های جاری را دارد.

### `permissions`

سه عملیات جدا از هم و هرکدام با `true` یا `false`:

- `preview`: پیش‌نمایش
- `read`: مطالعه‌ی آنلاین
- `download`: دانلود

فرانت دکمه‌ها را فقط بر اساس این فیلد نشان می‌دهد، ولی کنترل نهایی همیشه با سرور است. اگر مجوز نباشد، درخواست مستقیم هم با 403 رد می‌شود.

### مقادیر `processing_status` (برای هر فایل)

- در اسپرینت ۱ همیشه `ready` است و فقط یعنی فایل ذخیره و اعتبارسنجی شده است.
- به استخراج متن یا نمایه‌سازی جست‌وجو مربوط نیست.
- شکست ذخیره یا اعتبارسنجی با کدهای خطا اعلام می‌شود و رکورد فایل ساخته نمی‌شود.
- مقادیر `processing` و `failed` برای اسپرینت‌های بعد (استخراج متن) رزرو شده‌اند.

## ایجاد منبع

`POST /resources/` (فقط کتابدار/مدیر) ← **201** با ساختار «جزئیات منبع» و `status: "draft"`.

```json
{
  "title": "عنوان",
  "author_ids": [1],
  "category_ids": [2],
  "publisher": "",
  "language": "fa",
  "publication_year": 1395,
  "calendar": "shamsi",
  "description": "",
  "keywords": "",
  "isbn": "",
  "access_policy": "public"
}
```

- فقط `title` الزامی است (حداکثر ۵۰۰ نویسه).
- اگر `publication_year` آمد، `calendar` هم الزامی است (خطا زیر کلید `calendar`). سال بین ۱ و ۲۲۰۰؛ `calendar` یکی از `shamsi` یا `gregorian`.
- شناسه‌ی ناموجود در `author_ids` یا `category_ids`: 400 با خطا زیر همان کلید.
- `status`، `is_deleted` و `created_by` را سرور تعیین می‌کند و اگر ارسال شوند نادیده گرفته می‌شوند.
- `access_policy` اختیاری است ولی برای انتشار الزامی است.
- مهمان 401، کاربر عادی 403.

## ویرایش منبع
(از ۲.۰: فیلد updated_at در PATCH الزامی است؛ بخش ۸ نسخه ۲.۰)

`PATCH /resources/{id}/` (فقط کتابدار/مدیر) ← **200** با ساختار «جزئیات منبع».

- فقط فیلدهای ارسال‌شده عوض می‌شوند.
- `author_ids` و `category_ids` اگر بیایند، جایگزین کل فهرست قبلی می‌شوند.
- منبع حذف‌شده: 404.
- `PUT` پشتیبانی نمی‌شود: 405.

## آپلود فایل

`POST /resources/{id}/files/` (فقط کتابدار/مدیر) با `multipart/form-data` و فیلد `file`.

**201:**
```json
{ "id": 5, "original_name": "book.pdf", "file_type": "pdf", "size": 1048576, "processing_status": "ready" }
```
`id` همان شناسه‌ی فایل است (همان `files[].id` و مقدار پارامتر `?file=`).

| وضعیت | مورد |
|---|---|
| 400 | فایل ارسال نشده (کلید `file`) |
| 401 / 403 | بدون ورود / نقش کافی نیست |
| 404 | منبع ناموجود یا حذف‌شده |
| 409 | `duplicate_file` با `existing_resource_id` (تشخیص در کل سامانه، بر اساس محتوا) |
| 413 | `file_too_large` با `max_size_bytes` |
| 415 | `unsupported_file_type` |

- فقط PDF و EPUB؛ نوع از روی **محتوا** بررسی می‌شود (نه فقط پسوند) و سرور تعیین می‌کند.
- آپلود فایل جدید از همان نوع، نسخه‌ی قبلی را غیرجاری می‌کند و نگه می‌دارد.
- آپلود وضعیت منبع را عوض نمی‌کند.

## چرخه‌ی انتشار

| متد | آدرس | دسترسی | پاسخ |
|---|---|---|---|
| POST | `/resources/{id}/publish/` | کتابدار/مدیر | 200 جزئیات منبع |
| POST | `/resources/{id}/archive/` | کتابدار/مدیر | 200 جزئیات منبع |
| DELETE | `/resources/{id}/` | مدیر | 204 (حذف منطقی) |

- **انتشار:** عنوان غیرخالی، حداقل یک فایل جاری و سیاست دسترسی معتبر لازم است. منبع `draft` یا `archived` منتشر می‌شود؛ اگر از قبل منتشرشده باشد، بدون تغییر 200 برمی‌گردد. انتشار ناقص:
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
  کلیدهای ممکن در `errors`: `title`، `file`، `access_policy`.
- **بایگانی:** فقط منبع `published`؛ در غیر این صورت 400 با `non_field_errors`.
- **حذف:** برای کتابدار 403.
- هر سه عملیات (و تغییر `access_policy` با PATCH) در `ActivityLog` ثبت می‌شوند.

## دریافت فایل

مطالعه و دانلود دو عملیات جدا هستند و هرکدام مجوز مستقل دارد (طبق `permissions` جزئیات منبع). فایل خصوصی آدرس عمومی یا دائمی ندارد و هر درخواست مجوز را دوباره بررسی می‌کند.

| متد | آدرس | مجوز لازم | پاسخ موفق |
|---|---|---|---|
| GET | `/resources/{id}/read/` | `read` | 200 باینری، `Content-Disposition: inline` |
| GET | `/resources/{id}/download/` | `download` | 200 باینری، `Content-Disposition: attachment` |
| GET | `/resources/{id}/preview/` | `preview` | در اسپرینت ۱ همیشه ممنوع: 403 `forbidden` |

### انتخاب فایل

- پارامتر اختیاری `?file=<id>`: مقدار آن همان `files[].id` در جزئیات منبع است.
- بدون این پارامتر، فایل با کمترین `id` از فایل‌های منبع داده می‌شود.
- همیشه نسخه‌ی جاری فایل داده می‌شود.
- مقدار غیرعددی برای `file`: 400 `validation_error`. شناسه‌ی ناموجود یا متعلق به منبع دیگر: 404 `not_found`.

### مهمان و توکن

- هدر `Authorization` اختیاری است. بدون آن، درخواست مثل مهمان بررسی می‌شود.
- منبع عمومی و منتشرشده را مهمان هم می‌تواند با `read` و `download` بگیرد (200).
- هدر `Authorization` نامعتبر یا منقضی همیشه 401 `unauthorized` است، حتی برای منبع عمومی. فرانت باید refresh کند و دوباره تلاش کند.

### ترتیب بررسی و کدهای خطا

1. توکن نامعتبر، منقضی یا حساب غیرفعال: 401 `unauthorized`. نبودن هدر خطا نیست.
2. اگر کاربر (یا مهمان) حتی اجازه‌ی دیدن اطلاعات منبع را ندارد (مثلاً منبع محرمانه، غیرعمومی برای مهمان، یا پیش‌نویس برای غیرکتابدار): **404** `not_found`، تا وجود منبع فاش نشود.
3. اگر اطلاعات منبع را می‌بیند ولی مجوز همان عملیات را ندارد: **403** `forbidden`. این شامل `preview` هم می‌شود.
4. منبع فایلی ندارد: 404 `not_found`.

نمونه 403:
```json
{ "code": "forbidden", "message": "شما مجوز دانلود این منبع را ندارید." }
```

### هدرهای پاسخ

- `Content-Type`: `application/pdf` یا `application/epub+zip`
- `Content-Disposition` با نام فایل اصلی. این هدر در `CORS_EXPOSE_HEADERS` قرار می‌گیرد، ولی فرانت نام را از `files[].original_name` می‌گیرد.
- `Cache-Control: private, no-store`
- `X-Content-Type-Options: nosniff`

### نکات فرانت

- فایل با درخواست احراز هویت‌شده و `responseType: "blob"` گرفته می‌شود و با `URL.createObjectURL` نمایش داده یا ذخیره می‌شود. توکن هرگز در آدرس نمی‌آید.
- چون پاسخ blob است، بدنه‌ی خطا هم blob می‌آید: ابتدا `await error.response.data.text()` و بعد `JSON.parse`.
- `permissions.preview` در اسپرینت ۱ همیشه `false` است و دکمه‌ی پیش‌نمایش غیرفعال می‌ماند.

## دسته‌ها و نویسنده‌ها

هر دو عمومی‌اند (بدون نیاز به ورود)، فقط `GET` دارند و خروجی آرایه‌ی ساده است، بدون صفحه‌بندی.

- `GET /categories/` ← 200، آرایه مرتب بر اساس نام: `[{id, name, parent}]` (`parent` شناسه‌ی والد یا `null`)
  ```json
  [
    { "id": 1, "name": "ادبیات", "parent": null },
    { "id": 3, "name": "رمان", "parent": 1 }
  ]
  ```
- `GET /authors/?search=متن` ← 200، آرایه `[{id, name}]`، حداکثر ۲۰ مورد، جستجوی بخشی از نام (بدون حساسیت به حروف بزرگ و کوچک)، مرتب بر اساس نام

## نکات کلی

- هر 404 (حتی شناسه‌ی ناموجود) قالب `{code: "not_found", message}` دارد.
- `file_type` در فهرست و جزئیات برای منبع بدون فایل `null` است.
- از نسخه ۲.۰ این مدل‌ها endpoint مدیریتی دارند (بخش‌های ۱ تا ۴ نسخه ۲.۰). اثر اشتراک و مجوز روی منابع همچنان از `access_status` و `permissions` دیده می‌شود.


## قواعد عمومی
- همه زمان‌ها ISO 8601 و UTC هستند (`2026-12-09T10:30:00Z`).
- فهرست‌های پنل (طرح‌ها، اشتراک‌ها، مجوزها، کاربران، سابقه، منابع پنل) همان قالب صفحه‌بندی فهرست منابع را دارند: `count`، `page`، `page_size`، `total_pages`، `next`، `previous`، `results` (پیش‌فرض ۱۰، حداکثر ۵۰). ترتیب همیشه پایدار است: مرتب‌سازی اصلی، بعد `id`.
- مهمان ← ۴۰۱. نقش ناکافی ← ۴۰۳ `forbidden`.
- کدهای ۴۰۹ جدید در جدول «کدهای خطا» آمده‌اند؛ بقیه خطاها هم همان قالب `{code, message, errors}` را دارند.
- در بدنه‌ی درخواست‌ها شناسه‌ها تخت‌اند (`user_id`، `plan_id`، `resource_id`، `category_id`، `group_id`) ولی در پاسخ‌ها به‌شکل آبجکت خوانا (`user`، `plan`، `grantee`، `target`) برمی‌گردند؛ این تفاوت عمدی است.
- هر عملیات مدیریتی در سابقه ثبت می‌شود (بخش ۴).

## ۱) طرح‌ها و اشتراک‌ها (فقط مدیر)

| متد | آدرس | شرح |
|---|---|---|
| GET | `/plans/?is_active=&page=` | فهرست طرح‌ها |
| POST | `/plans/` | ساخت طرح ← 201 |
| PATCH | `/plans/{id}/` | ویرایش طرح ← 200 |
| GET | `/subscriptions/?user=&plan=&status=&page=` | فهرست اشتراک‌ها (`status` یکی از `active`، `expired`، `cancelled`) |
| POST | `/subscriptions/` | فعال‌سازی دستی ← 201 |
| POST | `/subscriptions/{id}/renew/` | تمدید ← 200 |
| POST | `/subscriptions/{id}/cancel/` | لغو ← 200 |

بدنه ساخت طرح:
```json
{ "name": "طرح ماهانه", "duration_days": 30, "description": "", "is_active": true, "category_ids": [2], "resource_ids": [] }
```
نمونه طرح در پاسخ:
```json
{
  "id": 1, "name": "طرح ماهانه", "duration_days": 30, "description": "", "is_active": true,
  "categories": [{ "id": 2, "name": "علوم کامپیوتر" }],
  "resources": [],
  "created_at": "2026-12-09T10:30:00Z"
}
```
- `name` یکتا است و `duration_days` عدد مثبت است (خطا زیر همان کلید).
- تغییر `duration_days` روی اشتراک‌های موجود اثر نمی‌گذارد (`end_date` آن‌ها ثابت است).
- غیرفعال‌کردن طرح (`is_active: false`) دسترسی همه اشتراک‌های آن را از درخواست بعدی قطع می‌کند. عضویت در طرح فقط منابع پوشش‌داده‌شده را باز می‌کند.

بدنه فعال‌سازی: `{ "user_id": 12, "plan_id": 1, "request_id": "uuid" }`
- شروع = اکنون و پایان = شروع + `duration_days`.
- اگر برای همین کاربر و طرح اشتراکی با وضعیت فعال (حتی از نظر زمان منقضی) هست ← 409 `already_exists` با `subscription_id` در پاسخ. باید تمدید شود.
- طرح یا کاربر غیرفعال ← 400 با کلید `plan_id` یا `user_id`.

`request_id` (UUID) در بدنه‌ی فعال‌سازی و تمدید الزامی است و یک کلید یکتای سراسری است؛ فرانت برای هر کلیک یکی می‌سازد.
- تکرار همان `request_id` برای همان عملیات (همان کاربر و طرح در فعال‌سازی، همان اشتراک در تمدید) عملیات را دوباره اجرا نمی‌کند و 200 با وضعیت فعلی همان اشتراک برمی‌گرداند (فعال‌سازی اولیه 201 است).
- استفاده از همان `request_id` برای درخواست متفاوت (کاربر، طرح یا اشتراک دیگر) ← 409 `already_exists` با `request_id` در پاسخ.
- `request_id` نامعتبر یا خالی ← 400 زیر `request_id`.
- مثال: `request_id = "9d1c…"` برای فعال‌سازی کاربر ۱۲ و طرح ۱ ← 201. تکرار همان بدنه با همان شناسه ← 200 بدون رکورد جدید. همان شناسه برای کاربر ۱۳ ← 409 `already_exists`.

قواعد تمدید:

| وضعیت فعلی | نتیجه |
|---|---|
| فعال (`end_date` در آینده) | `end_date` جدید = `end_date` فعلی + `duration_days` |
| منقضی (`end_date` گذشته) | `start_date` = اکنون، `end_date` = اکنون + `duration_days`، دوباره فعال |
| لغوشده | 400 با `non_field_errors`: «اشتراک لغوشده را نمی‌شود تمدید کرد؛ اشتراک جدید فعال کنید.» |

- `status` در پاسخ‌ها همیشه وضعیت **مؤثر** است: لحظه‌ای که `end_date` برسد (`end_date <= اکنون`) اشتراک `expired` است.
- لغو از درخواست بعدی اثر می‌کند و فایل‌هایی که قبلاً دریافت شده‌اند به‌دست ما پاک نمی‌شوند. لغوی که قبلاً لغو شده، بدون تغییر 200 می‌دهد.
- پرداخت واقعی نداریم. فعال‌سازی دستی نباید در رابط به‌عنوان پرداخت نمایش داده شود.

نمونه اشتراک:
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

`GET /auth/me/` فیلد جدید دارد (فقط اشتراک‌های خود کاربر، تازه‌ترین اول، حداکثر ۱۰، با وضعیت مؤثر):
```json
{
  "id": 12, "username": "demo_subscriber", "email": "…", "role": "user",
  "subscriptions": [
    { "id": 7, "plan": { "id": 1, "name": "طرح ماهانه" }, "status": "active",
      "start_date": "2026-12-01T00:00:00Z", "end_date": "2026-12-31T00:00:00Z" }
  ]
}
```

## ۲) مجوز اختصاصی (فقط مدیر)

| متد | آدرس | شرح |
|---|---|---|
| GET | `/grants/?user=&group=&resource=&category=&operation=&state=&page=` | فهرست |
| POST | `/grants/` | اعطا ← 201 |
| POST | `/grants/{id}/revoke/` | لغو ← 200 |

بدنه اعطا:
```json
{ "user_id": 12, "resource_id": "uuid", "operation": "read", "valid_from": null, "valid_until": "2027-01-30T00:00:00Z" }
```
- دقیقاً یکی از `user_id` و `group_id`، و دقیقاً یکی از `resource_id` و `category_id`. وگرنه 400 `non_field_errors`.
- `operation` یکی از `view_info`، `preview`، `read`، `download` است (مجوز `preview` ذخیره می‌شود ولی در این نسخه اثری ندارد).
- `valid_until` باید بعد از `valid_from` و در آینده باشد.
- مجوز یکسان لغونشده (همان گیرنده، هدف و عملیات) ← 409 `already_exists` با `grant_id`.
- گروه‌ها فعلاً فقط در پنل Django ساخته می‌شوند و endpoint مدیریت گروه نداریم.
- لغو رکورد را پاک نمی‌کند (`revoked_at` پر می‌شود) و از درخواست بعدی اثر می‌کند. لغوی که قبلاً لغو شده بدون تغییر 200 می‌دهد.

نمونه:
```json
{
  "id": 3,
  "grantee": { "type": "user", "id": 12, "name": "demo_researcher" },
  "target": { "type": "resource", "id": "uuid", "name": "عنوان منبع" },
  "operation": "read",
  "valid_from": null, "valid_until": "2027-01-30T00:00:00Z", "revoked_at": null,
  "state": "active",
  "granted_by": { "id": 1, "username": "demo_admin" },
  "created_at": "2026-12-09T10:30:00Z"
}
```
`state`: `active`، `scheduled` (`valid_from` در آینده)، `expired`، `revoked`.

## ۳) کاربران و نقش‌ها (فقط مدیر)

| متد | آدرس | شرح |
|---|---|---|
| GET | `/users/?search=&role=&is_active=&page=` | فهرست |
| POST | `/users/` | ساخت کاربر ← 201 |
| PATCH | `/users/{id}/` | تغییر `role` یا `is_active` ← 200 |

- بدنه ساخت: `{ "username", "email", "password", "role": "librarian" | "user" }`. رمز با اطلاعات کاربر سنجیده می‌شود و در هیچ پاسخی نمی‌آید. ساخت مدیر از این مسیر ممکن نیست.
- نمونه: `{ "id", "username", "email", "role", "is_active", "date_joined", "last_login" }`
- مدیر نمی‌تواند نقش یا فعال‌بودن حساب خودش را عوض کند (400 `non_field_errors`).
- تغییر نقش یا غیرفعال‌کردن آخرین مدیر فعال ← 409 `last_admin`.
- کاربر `superuser` با نقش `admin` نمایش داده می‌شود و از این مسیر تغییرپذیر نیست (400).
- با تغییر نقش یا غیرفعال‌کردن، همه refreshهای آن کاربر باطل می‌شوند. حساب غیرفعال با access معتبر هم 401 می‌گیرد، و نقش جدید از درخواست بعدی اعمال می‌شود.

## ۴) سابقه عملیات (فقط مدیر)

`GET /activity/?actor=&action=&result=&target_type=&target_id=&from=&to=&page=` فقط خواندنی و تازه‌ترین اول.
```json
{ "id": 41, "created_at": "2026-12-09T10:30:00Z", "actor": { "id": 1, "username": "demo_admin" },
  "action": "resource.publish", "target_type": "resource", "target_id": "uuid", "result": "success", "note": "" }
```
- `action` نام کامل است یا پیشوند با نقطه (`resource.`). `result` یکی از `success` و `failure`. `from` و `to` تاریخ یا زمان ISO و هر دو شامل‌اند. بازه برعکس ← 400 با کلید `to`.
- هرگز رمز، توکن یا متن فایل محرمانه در `note` نمی‌آید.
- نام‌های `action`: `resource.publish`، `resource.archive`، `resource.delete`، `resource.update_policy`، `file.extract`، `user.create`، `user.change_role`، `user.deactivate`، `user.activate`، `plan.create`، `plan.update`، `subscription.activate`، `subscription.renew`، `subscription.cancel`، `grant.create`، `grant.revoke`.

## ۵) منابع در پنل (کتابدار و مدیر)

`GET /panel/resources/?search=&status=&access_policy=&file_type=&extraction=&page=&page_size=`
- منابع حذف‌شده نمی‌آیند. پیش‌نویس و بایگانی‌شده می‌آیند. ترتیب: `-updated_at` و بعد `id`.
- `search` روی عنوان و نام نویسنده است (با نرمال‌سازی بخش ۹).
- `extraction` روی فایل‌های جاری اعمال می‌شود: `pending`، `processing`، `done`، `failed`، `no_text`، یا `no_file` (بدون فایل جاری).
- اگر `file_type` هم آمده باشد فقط فایل جاری همان نوع بررسی می‌شود؛ منبعی که فایل جاری آن نوع ندارد نتیجه نمی‌دهد. بدون `file_type`، وجود **حداقل یک** فایل جاری با وضعیت خواسته‌شده کافی است.
  مثال: منبعی با PDF جاری `done` و EPUB جاری `pending` در `?file_type=pdf&extraction=done` می‌آید، ولی در `?extraction=pending` هم می‌آید (چون EPUB در انتظار است).
```json
{
  "id": "uuid", "title": "…", "authors": [{ "id": 1, "name": "…" }],
  "status": "draft", "access_policy": "public", "file_type": "pdf",
  "created_by": { "id": 3, "username": "demo_librarian" },
  "created_at": "…", "updated_at": "…",
  "files": [ { "id": 5, "original_name": "book.pdf", "file_type": "pdf", "size": 1048576,
               "extraction_status": "done", "extraction_error": "", "extracted_at": "…" } ]
}
```

## ۶) استخراج متن (کتابدار و مدیر)

- هر آیتم `files[]` در جزئیات و پنل فیلد `extraction_status` دارد (`pending`، `processing`، `done`، `failed`، `no_text`). فیلدهای `extraction_error` و `extracted_at` فقط برای کتابدار و مدیر پر می‌شوند و برای بقیه `null` هستند.
- `processing_status: "ready"` فقط یعنی فایل ذخیره و اعتبارسنجی شده. به استخراج متن ربطی ندارد.
- هر نسخه جدید فایل با `pending` شروع می‌شود. اجرای واقعی با یک دستور سرور (`process_extractions`) انجام می‌شود و پاسخ آپلود منتظرش نمی‌ماند.
- `no_text` یعنی فایل متن قابل استخراج ندارد (مثلاً اسکن). خطا نیست و تا اضافه‌شدن OCR جست‌وجو فقط با فراداده انجام می‌شود. `failed` هرگز موفقیت اعلام نمی‌شود و `extraction_error` پیام کوتاه خطا را دارد.
- `POST /resources/{id}/files/{file_id}/extract/` ← 202 با `{ "id": 5, "extraction_status": "pending" }`. اگر همان لحظه در حال پردازش است ← 409 `already_processing`. منبع حذف‌شده یا فایل ناموجود ← 404.

## ۷) جست‌وجو در `GET /resources/`

| پارامتر | شرح |
|---|---|
| `search` | جست‌وجوی نرمال‌شده در عنوان، نام نویسنده، ناشر، کلمات کلیدی و توضیحات. همه کلمه‌ها باید پیدا شوند و هر کلمه به‌صورت پیشوند هم تطبیق می‌خورد. حداقل ۲ و حداکثر ۱۰۰ نویسه، وگرنه 400 زیر `search` |
| `in_text` | `true`: علاوه بر فراداده در متن استخراج‌شده فایل جاری هم می‌گردد. فقط روی منابعی که کاربر مجوز `read` آن‌ها را دارد (نه فقط دیدن اطلاعات) |
| `calendar` | `shamsi` یا `gregorian` |
| `year_from`، `year_to` | بازه سال انتشار؛ بدون `calendar` ← 400 زیر `calendar`. عدد نامعتبر یا `year_from` بزرگ‌تر از `year_to` ← 400 زیر همان کلید. فقط منابع با همان تقویم مقایسه می‌شوند و هیچ تبدیلی بین شمسی و میلادی انجام نمی‌شود |
| `accessible` | `true`: فقط منابعی که کاربر مجوز `read` یا `download` آن‌ها را دارد (با اشتراک یا مجوز اختصاصی) |
| `ordering` | پیش‌فرض: `relevance` وقتی `search` هست و `-created_at` وقتی نیست. مقدارهای مجاز: `relevance` (بدون `search` ← 400)، `-created_at`، `created_at`، `title`، `-title`، `publication_year`، `-publication_year` (این دو فقط با `calendar` و فقط منابع همان تقویم) |

- رتبه‌بندی `relevance`: امتیاز هر منبع با `ts_rank_cd` روی بردار جست‌وجو محاسبه می‌شود (بردار فراداده، به‌علاوهٔ بردار متن وقتی `in_text=true` است). ترتیب: امتیاز نزولی، سپس `-created_at`، سپس `id`. امتیاز عددی در پاسخ برنمی‌گردد.
  مثال: اگر دو منبع امتیاز برابر داشته باشند، منبعی که `created_at` جدیدتری دارد اول می‌آید و در تساوی کامل، `id` تعیین‌کننده است.
- فیلتر `category` و بقیه همان قبلی‌اند. فیلترهای مختلف با «و» ترکیب می‌شوند.
- با `search` در هر آیتم فیلد `matched_in` می‌آید: `["metadata"]`، `["text"]` یا هر دو. منبع وقتی پیدا می‌شود که همه کلمه‌ها در فراداده یا همه در متن باشند (ترکیب دو منبع جدا لازم نیست).
- **امتیاز `relevance`:** با `ts_rank_cd` محاسبه می‌شود. بردار متنِ فایل فقط برای منابعی وارد امتیاز می‌شود که کاربر مجوز `read` آن‌ها را دارد؛ برای بقیه فقط فراداده (عنوان، نویسنده، ناشر، کلمات کلیدی، توضیحات) در امتیاز حساب می‌شود، تا متن منبع غیرمجاز روی ترتیب نتیجه اثر نگذارد. اگر امتیاز دو منبع برابر باشد، ترتیب با `id` پایدار می‌ماند.
- `count` و نتیجه فقط از منابع مجاز ساخته می‌شود. متن و خلاصه‌ای از منبع غیرمجاز هرگز برنمی‌گردد.
- بعد از بایگانی، حذف یا لغو مجوز، نتیجه از درخواست بعدی اثر می‌کند.
- نتیجه خالی 200 با `count: 0` است.
- محدودیت درخواست: `in_text=true` تا ۳۰ در دقیقه و بقیه تا ۱۲۰ در دقیقه (به ازای کاربر یا آدرس). بیشتر ← 429 `throttled` با `retry_after`.

## ۸) هشدار مشابه و تعارض ویرایش

**هشدار مشابه (کتابدار و مدیر):** `GET /resources/similar/?title=&isbn=&exclude=<id>` ← 200:
```json
{ "title_matches": [{ "id": "uuid", "title": "…", "status": "published" }], "isbn_matches": [] }
```
- عنوان مشابه یعنی بعد از نرمال‌سازی و حذف فاصله و علائم برابر باشد. شابک مشابه یعنی بعد از حذف خط تیره و فاصله برابر باشد. حداکثر ۵ مورد از هر نوع، منبع حذف‌شده نمی‌آید.
- بدون `title` و `isbn` ← 400.
- پاسخ‌های موفق `POST /resources/` و `PATCH /resources/{id}/` هم فیلد `warnings` دارند: `[{ "code": "similar_title" | "similar_isbn", "message": "…", "resource_ids": ["uuid"] }]`.
- هشدار **هرگز مانع ثبت نیست** و چیزی حذف نمی‌کند.

**تعارض ویرایش:** در `PATCH /resources/{id}/` فیلد `updated_at` (همان مقداری که در جزئیات گرفته‌اید) الزامی است.
- نبودن آن ← 400 زیر `updated_at`.
- اگر منبع بعد از آن ویرایش، بایگانی یا منتشر شده باشد ← 409:
```json
{ "code": "edit_conflict", "message": "این منبع بعد از باز کردن فرم تغییر کرده است.", "current_updated_at": "2026-12-09T11:00:00Z" }
```
فرانت باید داده‌های کاربر را نگه دارد، تعارض را نشان بدهد و اجازه بارگذاری دوباره بدهد. تغییری بی‌صدا بازنویسی نمی‌شود.

## ۹) نرمال‌سازی فارسی (برای جست‌وجو و تشخیص مشابه)
فقط در جست‌وجو اعمال می‌شود و متن ذخیره‌شده هرگز عوض نمی‌شود. به ترتیب:
1. `NFKC`
2. `ي ى` ← `ی`، `ك` ← `ک`، `ة` ← `ه`، `أ إ` ← `ا`، `ؤ` ← `و`
3. حذف اعراب و علامت‌های ترکیبی، کشیده (ـ) و نیم‌فاصله (ZWNJ)
4. ارقام فارسی و عربی ← لاتین
5. فاصله‌های پشت‌سرهم ← یکی، حذف فاصله ابتدا و انتها، حروف لاتین کوچک

مثال: `می‌خواهم` ← `میخواهم` و `سال ۱۳۹۰` ← `سال 1390`. محدودیت شناخته‌شده: «می خواهم» (با فاصله) با «میخواهم» یکی نمی‌شود.