
require("dotenv").config();

const express = require("express");
const crypto = require("crypto");
const { Telegraf, session, Markup } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const bot = new Telegraf(process.env.BOT_TOKEN);

const db = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

bot.use(session());

const PORT = process.env.PORT || 3000;
const WEBHOOK_SECRET =
  process.env.WEBHOOK_SECRET ||
  crypto.randomBytes(24).toString("hex");

const WEBHOOK_PATH = `/telegram/${WEBHOOK_SECRET}`;

const orientations = [
  "Гей",
  "Лесбиянка",
  "Бисексуал",
  "Трансгендер",
  "Пансексуал",
  "Квир",
  "Другое"
];

const getMenu = hasProfile => {
  return Markup.keyboard([
    ["🔎 Смотреть анкеты"],
    [
      hasProfile ? "👤 Моя анкета" : "➕ Создать анкету",
      "❤️ Мои симпатии"
    ],
    ["⚙️ Настройки"]
  ]).resize();
};

const getProfile = async id => {
  const { data, error } = await db
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  return data;
};

function startRegistration(ctx) {
  ctx.session = { step: "username" };
  return ctx.reply("Введи свой Telegram username без @:");
}

async function sendProfile(ctx, p) {
  const caption =
    `🌈 ${p.name}, ${p.age}\n` +
    `📍 ${p.city}\n` +
    `🏳️‍🌈 ${p.orientation}\n` +
    `💞 Ищет: ${p.looking_for}\n\n` +
    `${p.bio || "Без описания"}`;

  return ctx.replyWithPhoto(p.photo_file_id, {
    caption,
    ...Markup.inlineKeyboard([
      [
        Markup.button.callback("❤️ Нравится", `like:${p.id}`),
        Markup.button.callback("👎 Пропустить", `pass:${p.id}`)
      ]
    ])
  });
}

async function nextProfile(ctx) {
  const me = await getProfile(ctx.from.id);

  if (!me) {
    return ctx.reply(
      "Сначала создай свою анкету:",
      getMenu(false)
    );
  }

  const [{ data: profiles }, { data: likes }, { data: passes }] =
    await Promise.all([
      db.from("profiles").select("*").limit(500),
      db.from("likes").select("to_id").eq("from_id", ctx.from.id),
      db.from("passes").select("to_id").eq("from_id", ctx.from.id)
    ]);

  const excluded = new Set([
    ctx.from.id,
    ...(likes || []).map(x => x.to_id),
    ...(passes || []).map(x => x.to_id)
  ]);

  const candidate = (profiles || []).find(p => {
    if (excluded.has(p.id)) return false;

    const theyAcceptMe =
      p.looking_for === "Все" ||
      p.looking_for === me.orientation;

    const IAcceptThem =
      me.looking_for === "Все" ||
      me.looking_for === p.orientation;

    return theyAcceptMe && IAcceptThem;
  });

  if (!candidate) {
    return ctx.reply("Пока нет новых подходящих анкет. Загляни позже ❤️");
  }

  return sendProfile(ctx, candidate);
}

// START
bot.start(async ctx => {
  try {
    const p = await getProfile(ctx.from.id);

    return ctx.reply(
      "🏳️‍🌈 Добро пожаловать в LGBT UA!\n\n" +
      "Знакомства, общение и новые отношения.\n\n" +
      "Регистрация доступна только с 18 лет.",
      getMenu(!!p)
    );
  } catch (e) {
    console.error(e);
    return ctx.reply("Ошибка базы данных.", getMenu(false));
  }
});

// МОЯ АНКЕТА
bot.hears(
  ["➕ Создать анкету", "👤 Моя анкета"],
  async ctx => {
    try {
      const p = await getProfile(ctx.from.id);

      if (!p) return startRegistration(ctx);

      return ctx.reply(
        `👤 ${p.name}, ${p.age}\n` +
        `📍 ${p.city}\n` +
        `🏳️‍🌈 ${p.orientation}\n` +
        `💞 Ищет: ${p.looking_for}\n` +
        `📝 ${p.bio || "Без описания"}`,
        Markup.inlineKeyboard([
          [Markup.button.callback("✏️ Изменить анкету", "register")],
          [Markup.button.callback("🗑 Удалить мою анкету", "delete_profile")]
        ])
      );
    } catch (e) {
      console.error(e);
      return ctx.reply("Ошибка базы данных.");
    }
  }
);

bot.action("register", async ctx => {
  await ctx.answerCbQuery();
  return startRegistration(ctx);
});

// УДАЛЕНИЕ АНКЕТЫ
bot.action("delete_profile", async ctx => {
  await ctx.answerCbQuery();

  const p = await getProfile(ctx.from.id);

  if (!p) {
    return ctx.reply("У тебя нет опубликованной анкеты.", getMenu(false));
  }

  return ctx.reply(
    "⚠️ Ты действительно хочешь удалить свою анкету?\n\n" +
    "Будут удалены:\n" +
    "• Твоя анкета\n" +
    "• Твои лайки и пропуски\n" +
    "• Совпадения с другими пользователями\n\n" +
    "Это действие нельзя отменить.",
    Markup.inlineKeyboard([
      [
        Markup.button.callback("🗑 Да, удалить", "confirm_delete_profile"),
        Markup.button.callback("❌ Отмена", "cancel_delete_profile")
      ]
    ])
  );
});

bot.action("confirm_delete_profile", async ctx => {
  await ctx.answerCbQuery();

  const id = ctx.from.id;

  try {
    const { error: matchesError } = await db
      .from("matches")
      .delete()
      .or(`user1.eq.${id},user2.eq.${id}`);

    if (matchesError) throw matchesError;

    const { error: likesError } = await db
      .from("likes")
      .delete()
      .or(`from_id.eq.${id},to_id.eq.${id}`);

    if (likesError) throw likesError;

    const { error: passesError } = await db
      .from("passes")
      .delete()
      .or(`from_id.eq.${id},to_id.eq.${id}`);

    if (passesError) throw passesError;

    const { error: profileError } = await db
      .from("profiles")
      .delete()
      .eq("id", id);

    if (profileError) throw profileError;

    ctx.session = {};

    return ctx.reply(
      "✅ Твоя анкета успешно удалена!\n\n" +
      "Все связанные лайки, пропуски и совпадения также удалены.\n\n" +
      "Если захочешь вернуться, сможешь создать новую анкету.",
      getMenu(false)
    );
  } catch (e) {
    console.error("Profile deletion error:", e);
    return ctx.reply("❌ Не удалось полностью удалить анкету. Попробуй позже.");
  }
});

bot.action("cancel_delete_profile", async ctx => {
  await ctx.answerCbQuery("Удаление отменено");

  return ctx.reply(
    "Удаление отменено. Твоя анкета остаётся опубликованной.",
    getMenu(true)
  );
});

// ПРОСМОТР АНКЕТ
bot.hears("🔎 Смотреть анкеты", nextProfile);

// МОИ СИМПАТИИ
bot.hears("❤️ Мои симпатии", async ctx => {
  try {
    const { data: likes, error } = await db
      .from("likes")
      .select("from_id")
      .eq("to_id", ctx.from.id)
      .eq("approved", false);

    if (error) throw error;

    if (!likes || likes.length === 0) {
      return ctx.reply("Пока никто не поставил тебе новых лайков ❤️");
    }

    await ctx.reply(`❤️ Тебя лайкнули: ${likes.length}`);

    for (const like of likes) {
      const p = await getProfile(like.from_id);
      if (!p) continue;

      await ctx.replyWithPhoto(p.photo_file_id, {
        caption:
          `❤️ Этот человек поставил тебе лайк!\n\n` +
          `👤 ${p.name}, ${p.age}\n` +
          `📍 ${p.city}\n` +
          `🏳️‍🌈 ${p.orientation}\n` +
          `💞 Ищет: ${p.looking_for}\n\n` +
          `${p.bio || "Без описания"}`,
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback("❤️ Одобрить", `approve:${p.id}`),
            Markup.button.callback("❌ Отклонить", `reject:${p.id}`)
          ]
        ])
      });
    }
  } catch (e) {
    console.error(e);
    return ctx.reply("Не удалось загрузить лайки.");
  }
});

// ОДОБРЕНИЕ ЛАЙКА
bot.action(/^approve:(\d+)$/, async ctx => {
  const target = Number(ctx.match[1]);
  const me = ctx.from.id;

  try {
    if (target === me) {
      return ctx.answerCbQuery("Нельзя одобрить собственную анкету.");
    }

    const { data: incoming, error } = await db
      .from("likes")
      .select("*")
      .eq("from_id", target)
      .eq("to_id", me)
      .maybeSingle();

    if (error) throw error;

    if (!incoming) {
      return ctx.answerCbQuery("Этот лайк уже обработан.");
    }

    if (incoming.approved) {
      return ctx.answerCbQuery("Эта симпатия уже одобрена.");
    }

    const { error: updateError } = await db
      .from("likes")
      .update({ approved: true })
      .eq("from_id", target)
      .eq("to_id", me)
      .eq("approved", false);

    if (updateError) throw updateError;

    await ctx.answerCbQuery("❤️ Симпатия одобрена!");

    await ctx.editMessageReplyMarkup({
      inline_keyboard: []
    });

    const { data: reverse, error: reverseError } = await db
      .from("likes")
      .select("*")
      .eq("from_id", me)
      .eq("to_id", target)
      .eq("approved", true)
      .maybeSingle();

    if (reverseError) throw reverseError;

    if (reverse) {
      const user1 = Math.min(me, target);
      const user2 = Math.max(me, target);

      const { error: matchError } = await db
        .from("matches")
        .upsert({ user1, user2 });

      if (matchError) throw matchError;

      const p1 = await getProfile(me);
      const p2 = await getProfile(target);

      const link1 = p1?.username
        ? `https://t.me/${p1.username}`
        : "Username не указан";

      const link2 = p2?.username
        ? `https://t.me/${p2.username}`
        : "Username не указан";

      await ctx.reply(
        `💖 ВЗАИМНАЯ СИМПАТИЯ!\n\n` +
        `Вы понравились друг другу!\n\n` +
        `👤 ${p2.name}\n` +
        `Telegram: ${link2}`
      );

      await bot.telegram.sendMessage(
        target,
        `💖 ВЗАИМНАЯ СИМПАТИЯ!\n\n` +
        `Вы понравились друг другу!\n\n` +
        `👤 ${p1.name}\n` +
        `Telegram: ${link1}`
      );
    } else {
      await ctx.reply(
        "❤️ Ты одобрил симпатию!\n\n" +
        "Если этот человек тоже одобрит твою анкету, вы получите взаимную симпатию."
      );
    }
  } catch (e) {
    console.error("Approve error:", e);
    return ctx.reply("Не удалось одобрить симпатию.");
  }
});

// ОТКЛОНЕНИЕ ЛАЙКА
bot.action(/^reject:(\d+)$/, async ctx => {
  const target = Number(ctx.match[1]);
  const me = ctx.from.id;

  try {
    const { data, error } = await db
      .from("likes")
      .delete()
      .eq("from_id", target)
      .eq("to_id", me)
      .eq("approved", false)
      .select("from_id");

    if (error) throw error;

    if (!data || data.length === 0) {
      return ctx.answerCbQuery("Этот лайк уже обработан.");
    }

    await ctx.answerCbQuery("Симпатия отклонена.");

    await ctx.editMessageReplyMarkup({
      inline_keyboard: []
    });

    return ctx.reply("❌ Симпатия отклонена.");
  } catch (e) {
    console.error("Reject error:", e);
    return ctx.reply("Не удалось отклонить симпатию.");
  }
});

// НАСТРОЙКИ
bot.hears("⚙️ Настройки", ctx => {
  ctx.reply(
    "⚙️ Настройки LGBT UA",
    Markup.inlineKeyboard([
      [Markup.button.callback("🗑 Удалить мою анкету", "delete_profile")]
    ])
  );
});

// ВЫБОР ОРИЕНТАЦИИ
bot.action(/^orientation:(.+)$/, async ctx => {
  await ctx.answerCbQuery();

  if (ctx.session.step !== "orientation") return;

  ctx.session.orientation = ctx.match[1];
  ctx.session.step = "looking_for";

  return ctx.reply(
    "Кого ты ищешь?",
    Markup.inlineKeyboard([
      ...orientations.map(x => [
        Markup.button.callback(x, `looking:${x}`)
      ]),
      [Markup.button.callback("Всех", "looking:Все")]
    ])
  );
});

// КОГО ИЩЕТ ПОЛЬЗОВАТЕЛЬ
bot.action(/^looking:(.+)$/, async ctx => {
  await ctx.answerCbQuery();

  if (ctx.session.step !== "looking_for") return;

  ctx.session.looking_for = ctx.match[1];
  ctx.session.step = "bio";

  return ctx.reply("Расскажи немного о себе:");
});

// ОТПРАВКА ЛАЙКА
bot.action(/^like:(\d+)$/, async ctx => {
  await ctx.answerCbQuery();

  try {
    const target = Number(ctx.match[1]);
    const from = ctx.from.id;

    if (target === from) return;

    const { error } = await db.from("likes").upsert({
      from_id: from,
      to_id: target,
      approved: false
    });

    if (error) throw error;

    await ctx.reply("❤️ Лайк отправлен!");

    await nextProfile(ctx);
  } catch (e) {
    console.error(e);
    return ctx.reply("Не удалось обработать лайк.");
  }
});

// ПРОПУСК АНКЕТЫ
bot.action(/^pass:(\d+)$/, async ctx => {
  await ctx.answerCbQuery();

  try {
    const { error } = await db.from("passes").upsert({
      from_id: ctx.from.id,
      to_id: Number(ctx.match[1])
    });

    if (error) throw error;

    await nextProfile(ctx);
  } catch (e) {
    console.error(e);
    return ctx.reply("Не удалось пропустить анкету.");
  }
});

// ТЕКСТОВАЯ РЕГИСТРАЦИЯ
bot.on("text", async ctx => {
  const step = ctx.session?.step;
  if (!step) return;

  const value = ctx.message.text.trim();

  if (step === "username") {
    const username = value.replace(/^@/, "");

    if (!/^[a-zA-Z0-9_]{5,32}$/.test(username)) {
      return ctx.reply("Введи правильный Telegram username.");
    }

    ctx.session.username = username;
    ctx.session.step = "name";
    return ctx.reply("Как тебя называть?");
  }

  if (step === "name") {
    if (value.length > 40) {
      return ctx.reply("Имя должно быть не длиннее 40 символов.");
    }

    ctx.session.name = value;
    ctx.session.step = "age";
    return ctx.reply("Сколько тебе лет? Только 18+.");
  }

  if (step === "age") {
    const age = Number(value);

    if (!Number.isInteger(age) || age < 18 || age > 99) {
      return ctx.reply("Укажи возраст от 18 до 99 лет.");
    }

    ctx.session.age = age;
    ctx.session.step = "city";
    return ctx.reply("В каком городе живёшь?");
  }

  if (step === "city") {
    ctx.session.city = value.slice(0, 60);
    ctx.session.step = "orientation";

    return ctx.reply(
      "Выбери свою ориентацию:",
      Markup.inlineKeyboard(
        orientations.map(x => [
          Markup.button.callback(x, `orientation:${x}`)
        ])
      )
    );
  }

  if (step === "bio") {
    ctx.session.bio = value.slice(0, 500);
    ctx.session.step = "photo";
    return ctx.reply("Теперь отправь свою фотографию.");
  }

  if (step === "photo") {
    return ctx.reply("Отправь фотографию как изображение.");
  }
});

// СОХРАНЕНИЕ ФОТОГРАФИИ
bot.on("photo", async ctx => {
  if (ctx.session?.step !== "photo") return;

  try {
    const s = ctx.session;
    const photo = ctx.message.photo.at(-1).file_id;

    const { error } = await db.from("profiles").upsert({
      id: ctx.from.id,
      username: s.username,
      name: s.name,
      age: s.age,
      city: s.city,
      orientation: s.orientation,
      looking_for: s.looking_for,
      bio: s.bio,
      photo_file_id: photo
    });

    if (error) throw error;

    ctx.session = {};

    return ctx.reply(
      "🎉 Анкета опубликована!",
      getMenu(true)
    );
  } catch (e) {
    console.error(e);
    return ctx.reply("Не удалось сохранить анкету.");
  }
});

// ОШИБКИ
bot.catch(err => console.error("Bot error:", err));

app.get("/", (req, res) => {
  res.send("LGBT UA Bot is running!");
});

app.use(bot.webhookCallback(WEBHOOK_PATH));

app.listen(PORT, async () => {
  console.log(`LGBT UA server listening on ${PORT}`);

  try {
    const baseUrl = process.env.RENDER_EXTERNAL_URL;

    if (!baseUrl) {
      throw new Error("RENDER_EXTERNAL_URL is missing");
    }

    await bot.telegram.setWebhook(
      `${baseUrl}${WEBHOOK_PATH}`
    );

    console.log("Telegram webhook configured!");
  } catch (error) {
    console.error("Webhook error:", error);
  }
});
