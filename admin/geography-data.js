/* Bangladesh geography: 8 divisions, 64 districts (bilingual).
   Shared verbatim by public page, API validation and admin (separate
   deployments, so each carries its own copy; tests keep them identical). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.JonosarthoGeography = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var DIVISIONS = [
  {
    "slug": "barishal",
    "en": "Barishal",
    "bn": "বরিশাল",
    "districts": [
      {
        "slug": "barguna",
        "en": "Barguna",
        "bn": "বরগুনা"
      },
      {
        "slug": "barishal",
        "en": "Barishal",
        "bn": "বরিশাল"
      },
      {
        "slug": "bhola",
        "en": "Bhola",
        "bn": "ভোলা"
      },
      {
        "slug": "jhalokati",
        "en": "Jhalokati",
        "bn": "ঝালকাঠি"
      },
      {
        "slug": "patuakhali",
        "en": "Patuakhali",
        "bn": "পটুয়াখালী"
      },
      {
        "slug": "pirojpur",
        "en": "Pirojpur",
        "bn": "পিরোজপুর"
      }
    ]
  },
  {
    "slug": "chattogram",
    "en": "Chattogram",
    "bn": "চট্টগ্রাম",
    "districts": [
      {
        "slug": "bandarban",
        "en": "Bandarban",
        "bn": "বান্দরবান"
      },
      {
        "slug": "brahmanbaria",
        "en": "Brahmanbaria",
        "bn": "ব্রাহ্মণবাড়িয়া"
      },
      {
        "slug": "chandpur",
        "en": "Chandpur",
        "bn": "চাঁদপুর"
      },
      {
        "slug": "chattogram",
        "en": "Chattogram",
        "bn": "চট্টগ্রাম"
      },
      {
        "slug": "coxs-bazar",
        "en": "Cox's Bazar",
        "bn": "কক্সবাজার"
      },
      {
        "slug": "cumilla",
        "en": "Cumilla",
        "bn": "কুমিল্লা"
      },
      {
        "slug": "feni",
        "en": "Feni",
        "bn": "ফেনী"
      },
      {
        "slug": "khagrachhari",
        "en": "Khagrachhari",
        "bn": "খাগড়াছড়ি"
      },
      {
        "slug": "lakshmipur",
        "en": "Lakshmipur",
        "bn": "লক্ষ্মীপুর"
      },
      {
        "slug": "noakhali",
        "en": "Noakhali",
        "bn": "নোয়াখালী"
      },
      {
        "slug": "rangamati",
        "en": "Rangamati",
        "bn": "রাঙ্গামাটি"
      }
    ]
  },
  {
    "slug": "dhaka",
    "en": "Dhaka",
    "bn": "ঢাকা",
    "districts": [
      {
        "slug": "dhaka",
        "en": "Dhaka",
        "bn": "ঢাকা"
      },
      {
        "slug": "faridpur",
        "en": "Faridpur",
        "bn": "ফরিদপুর"
      },
      {
        "slug": "gazipur",
        "en": "Gazipur",
        "bn": "গাজীপুর"
      },
      {
        "slug": "gopalganj",
        "en": "Gopalganj",
        "bn": "গোপালগঞ্জ"
      },
      {
        "slug": "kishoreganj",
        "en": "Kishoreganj",
        "bn": "কিশোরগঞ্জ"
      },
      {
        "slug": "madaripur",
        "en": "Madaripur",
        "bn": "মাদারীপুর"
      },
      {
        "slug": "manikganj",
        "en": "Manikganj",
        "bn": "মানিকগঞ্জ"
      },
      {
        "slug": "munshiganj",
        "en": "Munshiganj",
        "bn": "মুন্সীগঞ্জ"
      },
      {
        "slug": "narayanganj",
        "en": "Narayanganj",
        "bn": "নারায়ণগঞ্জ"
      },
      {
        "slug": "narsingdi",
        "en": "Narsingdi",
        "bn": "নরসিংদী"
      },
      {
        "slug": "rajbari",
        "en": "Rajbari",
        "bn": "রাজবাড়ী"
      },
      {
        "slug": "shariatpur",
        "en": "Shariatpur",
        "bn": "শরীয়তপুর"
      },
      {
        "slug": "tangail",
        "en": "Tangail",
        "bn": "টাঙ্গাইল"
      }
    ]
  },
  {
    "slug": "khulna",
    "en": "Khulna",
    "bn": "খুলনা",
    "districts": [
      {
        "slug": "bagerhat",
        "en": "Bagerhat",
        "bn": "বাগেরহাট"
      },
      {
        "slug": "chuadanga",
        "en": "Chuadanga",
        "bn": "চুয়াডাঙ্গা"
      },
      {
        "slug": "jashore",
        "en": "Jashore",
        "bn": "যশোর"
      },
      {
        "slug": "jhenaidah",
        "en": "Jhenaidah",
        "bn": "ঝিনাইদহ"
      },
      {
        "slug": "khulna",
        "en": "Khulna",
        "bn": "খুলনা"
      },
      {
        "slug": "kushtia",
        "en": "Kushtia",
        "bn": "কুষ্টিয়া"
      },
      {
        "slug": "magura",
        "en": "Magura",
        "bn": "মাগুরা"
      },
      {
        "slug": "meherpur",
        "en": "Meherpur",
        "bn": "মেহেরপুর"
      },
      {
        "slug": "narail",
        "en": "Narail",
        "bn": "নড়াইল"
      },
      {
        "slug": "satkhira",
        "en": "Satkhira",
        "bn": "সাতক্ষীরা"
      }
    ]
  },
  {
    "slug": "mymensingh",
    "en": "Mymensingh",
    "bn": "ময়মনসিংহ",
    "districts": [
      {
        "slug": "jamalpur",
        "en": "Jamalpur",
        "bn": "জামালপুর"
      },
      {
        "slug": "mymensingh",
        "en": "Mymensingh",
        "bn": "ময়মনসিংহ"
      },
      {
        "slug": "netrokona",
        "en": "Netrokona",
        "bn": "নেত্রকোণা"
      },
      {
        "slug": "sherpur",
        "en": "Sherpur",
        "bn": "শেরপুর"
      }
    ]
  },
  {
    "slug": "rajshahi",
    "en": "Rajshahi",
    "bn": "রাজশাহী",
    "districts": [
      {
        "slug": "bogura",
        "en": "Bogura",
        "bn": "বগুড়া"
      },
      {
        "slug": "chapainawabganj",
        "en": "Chapainawabganj",
        "bn": "চাঁপাইনবাবগঞ্জ"
      },
      {
        "slug": "joypurhat",
        "en": "Joypurhat",
        "bn": "জয়পুরহাট"
      },
      {
        "slug": "naogaon",
        "en": "Naogaon",
        "bn": "নওগাঁ"
      },
      {
        "slug": "natore",
        "en": "Natore",
        "bn": "নাটোর"
      },
      {
        "slug": "pabna",
        "en": "Pabna",
        "bn": "পাবনা"
      },
      {
        "slug": "rajshahi",
        "en": "Rajshahi",
        "bn": "রাজশাহী"
      },
      {
        "slug": "sirajganj",
        "en": "Sirajganj",
        "bn": "সিরাজগঞ্জ"
      }
    ]
  },
  {
    "slug": "rangpur",
    "en": "Rangpur",
    "bn": "রংপুর",
    "districts": [
      {
        "slug": "dinajpur",
        "en": "Dinajpur",
        "bn": "দিনাজপুর"
      },
      {
        "slug": "gaibandha",
        "en": "Gaibandha",
        "bn": "গাইবান্ধা"
      },
      {
        "slug": "kurigram",
        "en": "Kurigram",
        "bn": "কুড়িগ্রাম"
      },
      {
        "slug": "lalmonirhat",
        "en": "Lalmonirhat",
        "bn": "লালমনিরহাট"
      },
      {
        "slug": "nilphamari",
        "en": "Nilphamari",
        "bn": "নীলফামারী"
      },
      {
        "slug": "panchagarh",
        "en": "Panchagarh",
        "bn": "পঞ্চগড়"
      },
      {
        "slug": "rangpur",
        "en": "Rangpur",
        "bn": "রংপুর"
      },
      {
        "slug": "thakurgaon",
        "en": "Thakurgaon",
        "bn": "ঠাকুরগাঁও"
      }
    ]
  },
  {
    "slug": "sylhet",
    "en": "Sylhet",
    "bn": "সিলেট",
    "districts": [
      {
        "slug": "habiganj",
        "en": "Habiganj",
        "bn": "হবিগঞ্জ"
      },
      {
        "slug": "moulvibazar",
        "en": "Moulvibazar",
        "bn": "মৌলভীবাজার"
      },
      {
        "slug": "sunamganj",
        "en": "Sunamganj",
        "bn": "সুনামগঞ্জ"
      },
      {
        "slug": "sylhet",
        "en": "Sylhet",
        "bn": "সিলেট"
      }
    ]
  }
];
  function division(slug) { return DIVISIONS.find(function (d) { return d.slug === slug; }) || null; }
  function district(divisionSlug, districtSlug) {
    var d = division(divisionSlug);
    if (!d) return null;
    return d.districts.find(function (x) { return x.slug === districtSlug; }) || null;
  }
  function isValidPair(divisionSlug, districtSlug) {
    if (!divisionSlug && !districtSlug) return true;
    if (!divisionSlug || !districtSlug) return false;
    return Boolean(district(divisionSlug, districtSlug));
  }
  function label(divisionSlug, districtSlug, language) {
    var d = division(divisionSlug), x = district(divisionSlug, districtSlug);
    if (!d || !x) return "";
    return language === "en" ? x.en + ", " + d.en : x.bn + ", " + d.bn;
  }
  return { DIVISIONS: DIVISIONS, division: division, district: district, isValidPair: isValidPair, label: label };
});
