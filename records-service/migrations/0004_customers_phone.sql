-- Телефони без пробілів: маскування PII у gateway (fp_shared/pii) розпізнає лише формат +380XXXXXXXXX. Ідемпотентно.
UPDATE customers SET phone = replace(phone, ' ', '') WHERE phone LIKE '% %';
