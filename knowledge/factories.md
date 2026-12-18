# Factories (user, 2026-12-16; built)

A user of the app belongs to one country and one factory. User management offers these as dropdowns.

The countries and factories are **master tables in PostgreSQL** (`countries`, `factories`). An administrator adds,
renames and deletes them on the **Settings** page. No code change is needed for a new factory.

- A rename is carried over to the users who are in that country or factory.
- A factory that still has users cannot be deleted: move the users first.
- A country that still has factories or users cannot be deleted.

The list the tables started with (`backend/masters.py`, `FIRST`):

| Country | Code | Factory |
| --- | --- | --- |
| Sri Lanka | CAL | Concord Apparel |
| Sri Lanka | MGL | MG Apparel |
| Sri Lanka | CML | Concord Manufacturing Pvt Ltd |
| Sri Lanka | GLL | Guston Lanka Pvt Ltd |
| Bangladesh | (none given) | Gava Pvt Ltd |
| Myanmar | GAN | Guston Amava Pvt Ltd |
| Myanmar | (none given) | Amava Pvt Ltd |
