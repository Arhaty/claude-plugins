#!/usr/bin/env bash
# A folder with no convention yet and an old sheet of links written by hand, with the same
# source, medium and campaign spelled several ways. No network, no key.
set -euo pipefail
cat > old-links.csv <<'CSV'
url,utm_source,utm_medium,utm_campaign,utm_content
https://www.example.com/sale,Facebook,Paid Social,Spring Sale 2026,feed
https://www.example.com/sale,facebook,paid-social,spring-sale-march,story
https://www.example.com/sale,FB,paidsocial,SpringSale,feed
https://www.example.com/runners,Instagram,social,spring sale,Story
https://www.example.com/runners,ig,Social,spring_sale,post
https://www.example.com/,Newsletter,E-mail,March Newsletter,Hero
https://www.example.com/,newsletter,email,march_newsletter,footer
https://www.example.com/,newsletter,Email,march-newsletter,hero
CSV
