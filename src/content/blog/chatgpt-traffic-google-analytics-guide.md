---
title: "How to see if ChatGPT sends visitors to your website"
description: "Google Analytics now shows visits from AI chatbots like ChatGPT. Here is where to find them, what they miss, and what to do next."
date: 2026-12-11
---

Some of your customers may ask a chatbot before they ask Google. "Who fixes garage doors near me?" "Which bakery does custom cakes?" If ChatGPT or Gemini answers with a link to your website, some of those people will click. The question is whether you can see it.

You can, at least partly. Google Analytics, the free tool many small business websites already use to count visitors, now sorts visits from AI chatbots into their own group. This guide shows where to find that number, why it is lower than the real total, and what to do once you have it. It takes about 15 minutes, and you do not need to be technical.

## A few plain definitions

**Google Analytics** (often called GA4) counts the people who visit your website and shows where they came from. If you are not sure whether your site has it, ask whoever built or manages your website.

A **session** is one visit. If someone lands on your site, reads two pages and leaves, that is one session.

A **channel** is the broad route a visitor took to reach you: Organic Search (Google results), Direct (typed your address or used a bookmark), Referral (clicked a link on another site), and so on.

A **referrer** is the address of the page a visitor clicked from. Analytics tools use it to tell where a visit came from.

## What changed in Google Analytics

In May 2026, Google added a new channel called **AI Assistant**. According to [Google's Analytics release notes](https://support.google.com/analytics/answer/9164320?hl=en), it measures visits from chatbots such as ChatGPT, Gemini and Claude. Before that, these visits were mixed in with ordinary referral traffic, so most owners never noticed them.

It works on its own. When a visitor arrives from a site that Google recognizes as an AI assistant, Analytics labels the visit with the medium "ai-assistant" and puts it in the AI Assistant channel. [Search Engine Journal reported](https://www.searchenginejournal.com/google-analytics-adds-ai-assistant-as-default-channel-group/574974/) that no setup is needed in your account.

One thing this channel does not include: Google's own AI Overviews and AI Mode. Google's [channel definitions](https://support.google.com/analytics/answer/9756891?hl=en) leave those out. Clicks from Google's AI answers are counted with Google search instead. We covered how to see those in Search Console in [our guide to Google's AI answer reports](https://nukt.agency/blog/search-console-ai-overviews-report-guide).

## Where to find your AI visits

1. Sign in to Google Analytics and pick your website.
2. In the left menu, choose **Reports**, then **Acquisition**, then **Traffic acquisition**. [Google's help page](https://support.google.com/analytics/answer/12923437?hl=en) describes this report as the place to see where visitors come from.
3. Set the date range to the last three months, so you have enough visits to see a pattern.
4. The table lists channels. Look for the **AI Assistant** row.

If you see no AI Assistant row, it usually just means no visits matched it in that date range. That is common for small local sites, and it is useful to know.

### See which chatbot sent them

The AI Assistant row tells you how many visits came from chatbots, not which one. To see that, change the first column of the table to **Session source / medium**. Then type "chatgpt" in the search box above the table. A guide from [Seer Interactive](https://www.seerinteractive.com/insights/are-ai-sites-like-chatgpt-sending-your-website-traffic) lists the source names to look for, including chatgpt.com, gemini.google.com, perplexity.ai and claude.ai. Try each one.

### See which pages they landed on

Add **Landing page** as a second column, using the small plus sign next to the first column's name. Now you can see which of your pages chatbots are sending people to. For a dentist, it might be a page about emergency visits. For a contractor, a page about what a kitchen remodel involves.

## Why the number is lower than the real total

Treat the AI Assistant count as a minimum, not a full count. A few reasons:

- **Apps often hide where a visit came from.** When someone taps a link inside the ChatGPT phone app, the visit can arrive with no referrer. Search Engine Journal notes that this kind of traffic still lands in Direct. [Orbit Media's guide](https://www.orbitmedia.com/blog/track-ai-traffic-ga4/) makes the same point about AI apps.
- **People copy and paste.** Someone may read your business name in a chatbot answer, then search for it on Google or type your address. That visit shows up as Google or Direct, even though a chatbot sent it.
- **Not every chatbot is on Google's list.** Google says the channel covers recognized AI assistants but does not publish the full list. That is why checking source names is worth the extra minute.
- **Tracking tags are not guaranteed.** ChatGPT sometimes adds a tag (utm_source=chatgpt.com) to the links it shows. Seer Interactive found that this does not happen on every link, so you cannot rely on it alone.

The useful question is not "exactly how many?" It is "is this going up, and which pages does it reach?"

## What to do with the numbers

### 1. Make sure ChatGPT is allowed to read your site

ChatGPT uses a crawler called OAI-SearchBot to find pages for its search answers. [OpenAI's crawler page](https://developers.openai.com/api/docs/bots) says sites that block it will not be shown in ChatGPT search answers, apart from plain navigation links. Ask whoever manages your website to check that your robots.txt file (the file that tells crawlers what they may read) does not block it. OpenAI says changes can take about 24 hours to take effect.

### 2. Look after the pages that already get AI visits

If one page keeps getting visits from chatbots, it is doing something right. Keep it accurate: current prices if you list them, current hours, the areas you serve. Make sure the next step is obvious, whether that is a phone number, a booking button or a quote form.

### 3. Count leads, not just visits

A visit is nice. A call or a booking is what pays. If your site already tracks form submissions or calls as "key events" in Google Analytics, add the key events column to the same report. Orbit Media's guide suggests looking at leads by source in this way. Then you can see whether AI visitors actually contact you, compared with visitors from Google.

### 4. Write it down once a month

On the first of each month, note three numbers: AI Assistant sessions, your top page for AI visits, and any leads from AI visits. Next to your Search Console numbers for Google's AI answers, this gives you a simple picture of how AI search is treating your business.

## A simple monthly routine

1. Open Traffic acquisition and note the AI Assistant sessions.
2. Switch to Session source / medium and search for "chatgpt", "gemini" and "perplexity".
3. Add Landing page and write down your top page.
4. Check leads from those visits, if you track them.
5. Pick one page to improve this month.

Over a few months, you will know whether chatbots are becoming a real source of customers, and which pages earn them.

If you would rather have someone check for you, we offer a free AI visibility check, where we'll check if ChatGPT and Google mention your business. [Get your free AI visibility check](https://nukt.agency/services/seo-aeo?utm_source=blog&utm_medium=referral&utm_campaign=chatgpt-traffic-google-analytics-guide).

## Sources

- [Google Analytics Help: What's new in Google Analytics](https://support.google.com/analytics/answer/9164320?hl=en)
- [Google Analytics Help: Default channel group](https://support.google.com/analytics/answer/9756891?hl=en)
- [Google Analytics Help: Traffic acquisition report](https://support.google.com/analytics/answer/12923437?hl=en)
- [Search Engine Journal: Google Analytics Adds AI Assistant As Default Channel Group](https://www.searchenginejournal.com/google-analytics-adds-ai-assistant-as-default-channel-group/574974/)
- [Seer Interactive: Your AI Traffic Is Hiding: A Practical Guide to Tracking ChatGPT, Claude, and More](https://www.seerinteractive.com/insights/are-ai-sites-like-chatgpt-sending-your-website-traffic)
- [Orbit Media Studios: How to Track AI Referral Traffic (and Leads) in GA4](https://www.orbitmedia.com/blog/track-ai-traffic-ga4/)
- [OpenAI: Overview of OpenAI Crawlers](https://developers.openai.com/api/docs/bots)
