# قرارداد API نسخه ۱.۴

آدرس پایه: `/api/` | فرمت: JSON (به‌جز آپلود فایل: `multipart/form-data`) | احراز هویت: هدر `Authorization: Bearer <access>`

> این سند **قرارداد بین فرانت و بک** است. جزئیات دقیق قوانین دیده‌شدن و دسترسی، سابقه‌ی عملیات و داده‌ی نمونه‌ی seed در [`api-reference.md`](api-reference.md) آمده است.

## تغییرات نسبت به ۱.۳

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
| GET | `/auth/me/` | — | 200 `{id, username, email, role}` |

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
- مرتب‌سازی ثابت است: جدیدترین اول
- صفحه‌ی خارج از محدوده: 404 `not_found`
- `search`: در اسپرینت ۱ فقط روی عنوان و نام نویسنده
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
- مدل‌های `Plan`، `Subscription`، `AccessGrant` و `ActivityLog` endpoint ندارند؛ اثر اشتراک و مجوز فقط از طریق `access_status` و `permissions` دیده می‌شود.