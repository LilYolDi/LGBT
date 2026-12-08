
require("dotenv").config();

const { Telegraf, session, Markup } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");

const bot = new Telegraf(process.env.BOT_TOKEN);

const db = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

bot.use(session());

const orientations = [
  "Гей",
  "Лесбиянка",
  "Бисексуал",
  "Трансгендер",
  "Пансексуал",
  "Квир",
  "Другое"
];

const menu = Markup.keyboard([
  ["🔎 Смотреть анкеты"],
  ["👤 Моя анкета", "❤️ Мои симпатии"],
  ["⚙️ Настройки"]
]).resize();

const orientationKeyboard = Markup.inlineKeyboard(
  orientations.map(x => [
    Markup.button.callback(x, "orientation:" + x)
  ])
);

const getProfile = async id => {
  const { data } = await db
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  return data;
};

async function sendProfile(ctx, p) {
  const caption =
    `🌈 ${p.name}, ${p.age}\n` +
    `📍 ${p.city}\n` +
    `🏳️‍🌈 ${p.orientation}\n` +
    `💞 Ищет: ${p.looking_for}\n\n` +
    `${p.bio || "Пока ничего не рассказал(а)."}`;

  await ctx.replyWithPhoto(p.photo_file_id, {
    caption,
    ...Markup.inlineKeyboard([
      [
        Markup.button.callback("❤️ Нравится", "like:" + p.id),
        Markup.button.callback("👎 Пропустить", "pass:" + p.id)
      ]
    ])
  });
}

async function nextProfile(ctx) {
  const me = await getProfile(ctx.from.id);

  if (!me) {
    return ctx.reply("Сначала создай свою анкету через 👤 Моя анкета.");
  }

  const { data: seenLikes } = await db
    .from("likes")
    .select("to_id")
    .eq("from_id", ctx.from.id);

  const { data: seenPasses } = await db
    .from("passes")
    .select("to_id")
    .eq("from_id", ctx.from.id);

  const excluded = [
    ctx.from.id,
    ...(seenLikes || []).map(x => x.to_id),
    ...(seenPasses || []).map(x => x.to_id)
  ];

  const { data: profiles, error } = await db
    .from("profiles")
    .select("*")
    .not("id", "in", `(${excluded.join(",")})`)
    .neq("id", ctx.from.id)
    .limit(30);

  if (error) {
    console.error(error);
    return ctx.reply("Не удалось загрузить анкеты.");
  }

  if (!profiles || profiles.length === 0) {
    return ctx.reply("Пока новых анкет нет. Загляни позже ❤️");
  }

  const candidate = profiles.find(p =>
    p.orientation === me.looking_for ||
    me.looking_for === "Все"
  );

  if (!candidate) {
    return ctx.reply("Пока нет подходящих анкет.");
  }

  return sendProfile(ctx, candidate);
}

bot.start(ctx => {
  ctx.session = {};
  ctx.reply(
    "🏳️‍🌈 Добро пожаловать в LGBT UA!\n\n" +
    "Здесь можно знакомиться, общаться и находить отношения.\n\n" +
    "Бот предназначен только для совершеннолетних (18+).",
    menu
  );
});

bot.hears("👤 Моя анкета", async ctx => {
  const p = await getProfile(ctx.from.id);

  if (p) {
    return ctx.reply(
      `👤 ${p.name}, ${p.age}\n` +
      `📍 ${p.city}\n` +
      `🏳️‍🌈 ${p.orientation}\n` +
      `💞 Ищет: ${p.looking_for}\n` +
      `📝 ${p.bio}`,
      Markup.inlineKeyboard([
        [Markup.button.callback("✏️ Создать заново", "register")]
      ])
    );
  }

  ctx.reply(
    "Создадим твою анкету. Тебе должно быть 18 лет или больше.\n\nВведи свой Telegram username без @:",
    menu
  );

  ctx.session.step = "username";
});

bot.action("register", async ctx => {
  await ctx.answerCbQuery();
  ctx.session = { step: "username" };
  ctx.reply("Введи Telegram username без @:");
});

bot.hears("🔎 Смотреть анкеты", ctx => nextProfile(ctx));

bot.hears("❤️ Мои симпатии", async ctx => {
  const { data } = await db
    .from("matches")
    .select("user1,user2")
    .or(`user1.eq.${ctx.from.id},user2.eq.${ctx.from.id}`);

  if (!data || !data.length) {
    return ctx.reply("Пока совпадений нет ❤️");
  }

  for (const m of data) {
    const otherId = m.user1 === ctx.from.id ? m.user2 : m.user1;
    const p = await getProfile(otherId);

    if (p) {
      await ctx.reply(
        `❤️ У вас взаимная симпатия!\n` +
        `${p.name}\nTelegram: @${p.username}\n` +
        `https://t.me/${p.username}`
      );
    }
  }
});

bot.hears("⚙️ Настройки", ctx =>
  ctx.reply("Настройки появятся в следующей версии.", menu)
);

bot.action(/^orientation:(.+)$/, async ctx => {
  await ctx.answerCbQuery();

  if (!ctx.session.step) return;

  ctx.session.orientation = ctx.match[1];
  ctx.session.step = "looking_for";

  ctx.reply(
    "Кого ты ищешь? Выбери ориентацию или категорию:",
    Markup.inlineKeyboard([
      ...orientations.map(x => [
        Markup.button.callback(x, "looking:" + x)
      ]),
      [Markup.button.callback("Всех", "looking:Все")]
    ])
  );
});

bot.action(/^looking:(.+)$/, async ctx => {
  await ctx.answerCbQuery();

  ctx.session.looking_for = ctx.match[1];
  ctx.session.step = "bio";

  ctx.reply("Напиши немного о себе:");
});

bot.action(/^like:(\d+)$/, async ctx => {
  await ctx.answerCbQuery();

  const target = Number(ctx.match[1]);
  const from = ctx.from.id;

  const { error } = await db.from("likes").upsert({
    from_id: from,
    to_id: target
  });

  if (error) return ctx.reply("Ошибка сохранения лайка.");

  const { data: reverse } = await db
    .from("likes")
    .select("*")
    .eq("from_id", target)
    .eq("to_id", from)
    .maybeSingle();

  if (reverse) {
    const user1 = Math.min(from, target);
    const user2 = Math.max(from, target);

    await db.from("matches").upsert({ user1, user2 });

    const p1 = await getProfile(from);
    const p2 = await getProfile(target);

    if (p1 && p2) {
      await bot.telegram.sendMessage(
        from,
        `💖 Взаимная симпатия!\n@${p2.username}\nhttps://t.me/${p2.username}`
      );

      await bot.telegram.sendMessage(
        target,
        `💖 Взаимная симпатия!\n@${p1.username}\nhttps://t.me/${p1.username}`
      );
    }
  } else {
    await ctx.reply("❤️ Лайк отправлен! Если симпатия взаимная, вы узнаете об этом.");
  }

  await nextProfile(ctx);
});

bot.action(/^pass:(\d+)$/, async ctx => {
  await ctx.answerCbQuery();

  await db.from("passes").upsert({
    from_id: ctx.from.id,
    to_id: Number(ctx.match[1])
  });

  await nextProfile(ctx);
});

bot.on("text", async ctx => {
  const step = ctx.session?.step;
  if (!step) return;

  const value = ctx.message.text.trim();

  if (step === "username") {
    const username = value.replace(/^@/, "");

    if (!/^[a-zA-Z0-9_]{5,32}$/.test(username)) {
      return ctx.reply("Введи корректный Telegram username.");
    }

    ctx.session.username = username;
    ctx.session.step = "name";
    return ctx.reply("Как тебя называть?");
  }

  if (step === "name") {
    ctx.session.name = value.slice(0, 40);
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
    return ctx.reply("В каком городе ты живёшь?");
  }

  if (step === "city") {
    ctx.session.city = value.slice(0, 60);
    ctx.session.step = "orientation";

    return ctx.reply(
      "Выбери свою ориентацию:",
      orientationKeyboard
    );
  }

  if (step === "bio") {
    ctx.session.bio = value.slice(0, 500);
    ctx.session.step = "photo";
    return ctx.reply("Теперь отправь свою фотографию.");
  }

  if (step === "photo") {
    return ctx.reply("Нужно отправить фотографию именно как фото, а не текст.");
  }
});

bot.on("photo", async ctx => {
  if (ctx.session?.step !== "photo") return;

  const photo = ctx.message.photo.at(-1).file_id;
  const s = ctx.session;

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

  if (error) {
    console.error(error);
    return ctx.reply("Не удалось сохранить анкету.");
  }

  ctx.session = {};

  ctx.reply("🎉 Твоя анкета опубликована!", menu);
});

bot.catch(err => console.error("Bot error:", err));

bot.launch()
  .then(() => console.log("LGBT UA started"))
  .catch(console.error);

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
