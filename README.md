# Поле чудес

Аркадный футбол 5 на 5 в дворовой коробке. Чистая статика: HTML, CSS и
несколько файлов JavaScript, без сборки. Работает как PWA, живёт на
GitHub Pages: https://zyablikovalex-art.github.io/congenial-happiness/

## Из чего состоит

| файл | за что отвечает |
|---|---|
| `game.js` | симуляция: мир, физика, ИИ, ввод, меню, сеть |
| `scene.js` | только отрисовка (Three.js), ничего не решает |
| `physics.js` | все настраиваемые числа физики, с расшифровкой в метрах |
| `net.js` | транспорт для игры по сети |
| `match-audio.js`, `assets/audio/` | звуки матча, фон двора и реакция зрителей |
| `sw.js` | service worker, офлайновый кэш |

## Версия релиза

Номер версии один на всю игру и **увеличивается на каждый релиз**. Держать
одинаковым в двух местах:

- `game.js` — `const APP_VERSION = N`, показывается в углу меню;
- `sw.js` — `const CACHE = "mini-football-vN"`, по нему обновляется кэш.

Если поднять только `APP_VERSION`, игрок увидит новый номер поверх старых
закэшированных файлов. Если только `CACHE` — номер в меню соврёт.

## Масштаб мира

Модель игрока — 86.7 мировых единиц от земли до макушки, это «185 см».
Значит **1 метр = 46.86 единиц**, одна единица = 2.13 см. Все размеры
площадки и все числа в `physics.js` посчитаны по этому курсу.

## Модели игроков

В `assets/anatomy.js` хранятся упрощённые сетки трёх вариантов головы и кисти.
Они получены из [MakeHuman hm08](https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/3dobjs/base.obj)
с [параметрами формы](https://github.com/makehumancommunity/makehuman/tree/master/makehuman/data/targets/macrodetails)
`african-male-young`, `asian-male-young` и `caucasian-male-young`.
Исходные файлы опубликованы под [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
Авторы исходных данных — Manuel Bastioni, Data Collection AB, Joel Palmius и Jonas Hauquier.
Координаты вершин записаны в десятых долях миллиметра, за ними идут индексы треугольников.
Форму, причёски, обувь и подвижные сегменты тела строит `scene.js`.
