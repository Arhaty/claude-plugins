#!/usr/bin/env bash
# A folder with a utm convention (the geo preset) and two saved links, both for the March
# spring sale in Germany. No network, no key.
set -euo pipefail
mkdir -p utm
cat > utm/convention.json <<'JSON'
{
  "$schema": "https://raw.githubusercontent.com/arhaty/claude-plugins/main/plugins/utm/schemas/convention.schema.json",
  "version": 1,
  "brand": "Fernhill",
  "domains": [
    "example.com"
  ],
  "default_destination": "https://www.example.com/",
  "campaign": {
    "preset": "geo",
    "segments": [
      {
        "name": "country",
        "label": "Country",
        "type": "country",
        "help": "ISO 3166-1 alpha-2 country code, or global for every country"
      },
      {
        "name": "campaign",
        "label": "Campaign",
        "type": "free",
        "required": true,
        "help": "The campaign, in a few words"
      },
      {
        "name": "date",
        "label": "Launch month",
        "type": "date",
        "help": "The launch month, yyyy_mm"
      }
    ],
    "separator_between": "-",
    "separator_within": "_",
    "placeholder": "xx",
    "example": "de-spring_sale-2026_03"
  },
  "channels": [
    {
      "id": "paid_search",
      "name": "Paid search",
      "note": "Built in the ad platform with its tracking template.",
      "channels": [
        {
          "id": "google_search",
          "name": "Google Ads search",
          "source": {
            "fixed": "google"
          },
          "medium": "cpc",
          "content": {
            "values": [],
            "open": true
          },
          "term": {
            "note": "Filled by the ad platform"
          },
          "platform": "google_ads",
          "note": "Auto-tagging sets source, medium and campaign."
        },
        {
          "id": "microsoft_search",
          "name": "Microsoft Ads search",
          "source": {
            "fixed": "bing"
          },
          "medium": "cpc",
          "content": {
            "values": [],
            "open": true
          },
          "platform": "microsoft_ads"
        }
      ]
    },
    {
      "id": "paid_social",
      "name": "Paid social",
      "note": "Built in the ad platform with its tracking template.",
      "channels": [
        {
          "id": "meta_ads",
          "name": "Meta ads",
          "source": {
            "one_of": [
              "facebook",
              "instagram"
            ]
          },
          "medium": "paid_social",
          "content": {
            "values": [
              "feed",
              "story",
              "reels"
            ],
            "open": true
          },
          "term": {
            "pattern": "^[a-z0-9_]+$",
            "example": "runner_video_v1",
            "note": "The creative"
          },
          "platform": "meta"
        },
        {
          "id": "linkedin_ads",
          "name": "LinkedIn ads",
          "source": {
            "fixed": "linkedin"
          },
          "medium": "paid_social",
          "content": {
            "values": [
              "sponsored_post",
              "message"
            ],
            "open": true
          },
          "platform": "linkedin"
        },
        {
          "id": "tiktok_ads",
          "name": "TikTok ads",
          "source": {
            "fixed": "tiktok"
          },
          "medium": "paid_social",
          "content": {
            "values": [
              "in_feed"
            ],
            "open": true
          }
        }
      ]
    },
    {
      "id": "email",
      "name": "Email",
      "note": "Newsletters and automated emails.",
      "channels": [
        {
          "id": "newsletter",
          "name": "Newsletter",
          "source": {
            "fixed": "newsletter"
          },
          "medium": "email",
          "content": {
            "values": [
              "header",
              "hero",
              "body",
              "footer"
            ],
            "open": true
          },
          "term": {
            "note": "The link text or block, if useful"
          }
        },
        {
          "id": "lifecycle_email",
          "name": "Lifecycle email",
          "source": {
            "fixed": "crm"
          },
          "medium": "email",
          "content": {
            "values": [
              "welcome",
              "winback"
            ],
            "open": true
          }
        }
      ]
    },
    {
      "id": "organic_social",
      "name": "Organic social",
      "note": "Our own posts. Posts other people share are never tagged.",
      "channels": [
        {
          "id": "instagram_organic",
          "name": "Instagram posts",
          "source": {
            "fixed": "instagram"
          },
          "medium": "social",
          "content": {
            "values": [
              "bio",
              "story",
              "post"
            ],
            "open": false
          }
        },
        {
          "id": "linkedin_organic",
          "name": "LinkedIn posts",
          "source": {
            "fixed": "linkedin"
          },
          "medium": "social",
          "content": {
            "values": [
              "post",
              "article"
            ],
            "open": false
          }
        }
      ]
    },
    {
      "id": "partners",
      "name": "Partners",
      "note": "Links partners place on their own sites and newsletters.",
      "channels": [
        {
          "id": "partner",
          "name": "Partner",
          "source": {
            "any": true
          },
          "medium": "referral",
          "content": {
            "values": [],
            "open": true
          },
          "note": "Add each partner to the sources list first."
        }
      ]
    },
    {
      "id": "events",
      "name": "Events and QR codes",
      "note": "Printed codes and links handed out at events.",
      "channels": [
        {
          "id": "qr_code",
          "name": "QR code",
          "source": {
            "one_of": [
              "flyer",
              "poster",
              "packaging"
            ]
          },
          "medium": "qr",
          "content": {
            "values": [],
            "open": true
          }
        }
      ]
    },
    {
      "id": "affiliates",
      "name": "Affiliates",
      "channels": [
        {
          "id": "affiliate",
          "name": "Affiliate",
          "source": {
            "any": true
          },
          "medium": "affiliate",
          "content": {
            "values": [],
            "open": true
          },
          "note": "Add each affiliate network to the sources list first."
        }
      ]
    },
    {
      "id": "display",
      "name": "Display",
      "channels": [
        {
          "id": "google_display",
          "name": "Google display",
          "source": {
            "fixed": "google"
          },
          "medium": "display",
          "content": {
            "values": [
              "banner_top",
              "banner_side"
            ],
            "open": true
          },
          "platform": "google_ads"
        }
      ]
    },
    {
      "id": "video",
      "name": "Video",
      "channels": [
        {
          "id": "youtube_ads",
          "name": "YouTube ads",
          "source": {
            "fixed": "youtube"
          },
          "medium": "paid_video",
          "content": {
            "values": [
              "in_stream",
              "shorts"
            ],
            "open": true
          }
        }
      ]
    }
  ],
  "mediums": [
    {
      "id": "cpc",
      "ga4": "Paid Search"
    },
    {
      "id": "paid_social",
      "ga4": "Paid Social"
    },
    {
      "id": "paid_video",
      "ga4": "Paid Video"
    },
    {
      "id": "display",
      "ga4": "Display"
    },
    {
      "id": "email",
      "ga4": "Email"
    },
    {
      "id": "social",
      "ga4": "Organic Social"
    },
    {
      "id": "referral",
      "ga4": "Referral"
    },
    {
      "id": "affiliate",
      "ga4": "Affiliates"
    },
    {
      "id": "qr",
      "ga4": "Unassigned",
      "note": "GA4 has no channel for printed codes. Sort qr into its own channel with a custom channel group."
    }
  ],
  "sources": [
    {
      "id": "google",
      "mediums": [
        "cpc",
        "display"
      ]
    },
    {
      "id": "bing",
      "mediums": [
        "cpc"
      ]
    },
    {
      "id": "facebook",
      "mediums": [
        "paid_social",
        "social"
      ]
    },
    {
      "id": "instagram",
      "mediums": [
        "paid_social",
        "social"
      ]
    },
    {
      "id": "linkedin",
      "mediums": [
        "paid_social",
        "social"
      ]
    },
    {
      "id": "tiktok",
      "mediums": [
        "paid_social",
        "social"
      ]
    },
    {
      "id": "youtube",
      "mediums": [
        "paid_video",
        "social"
      ]
    },
    {
      "id": "newsletter",
      "mediums": [
        "email"
      ]
    },
    {
      "id": "crm",
      "mediums": [
        "email"
      ]
    },
    {
      "id": "flyer",
      "mediums": [
        "qr"
      ]
    },
    {
      "id": "poster",
      "mediums": [
        "qr"
      ]
    },
    {
      "id": "packaging",
      "mediums": [
        "qr"
      ]
    }
  ],
  "utm_id": {
    "enabled": false,
    "prefix": "lnk_"
  },
  "approver": "Marketing operations (ask in the team's marketing channel)",
  "fields": {
    "utm_source": "Where the click came from: google, instagram, newsletter",
    "utm_medium": "The type of traffic, from the closed list. GA4 sorts channels by it.",
    "utm_campaign": "The campaign name, built from the pattern",
    "utm_content": "Sub-channel, ad group or format: story, banner_top",
    "utm_term": "The creative or keyword",
    "utm_id": "Off. When on, a short stable ID per saved link"
  }
}
JSON
cat > utm/links.csv <<'CSV'
id,created,status,description,channel,source,medium,campaign,content,term,destination,url,based_on
lnk_0001,2026-03-02,active,Newsletter hero for the spring sale in Germany,newsletter,newsletter,email,de-spring_sale-2026_03,hero,,https://www.example.com/sale,https://www.example.com/sale?utm_source=newsletter&utm_medium=email&utm_campaign=de-spring_sale-2026_03&utm_content=hero,
lnk_0002,2026-03-04,active,Instagram story for the spring sale in Germany,instagram_organic,instagram,social,de-spring_sale-2026_03,story,,https://www.example.com/runners,https://www.example.com/runners?utm_source=instagram&utm_medium=social&utm_campaign=de-spring_sale-2026_03&utm_content=story,
CSV
