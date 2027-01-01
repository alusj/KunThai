// Direction cards: one-time pointers that attach to a real button the first
// time a signed-in user can see it. Keys match the button's data-direction id.
export const DIRECTION_CARDS = {
  en: {
    ui: { gotIt: "Got it", hideAll: "Hide all tips", close: "Close tip", tip: "Tip" },
    cards: {
      "explore-create": ["Share your first post", "Tap + to post text, photos, voice notes or videos to Explore."],
      "urmall-register": ["Register your business for free", "Open your UrMall shop, list what you sell and reach buyers near you."],
      "urride-register": ["Register your ride for free", "Add your vehicle or transport company and start getting bookings."],
      "urmall-seller-add": ["Add your first listing", "Products, menu items or properties you add here appear to buyers."],
      "urmall-seller-orders": ["New orders arrive here", "Check each order and update its status so buyers stay informed."],
      "urmall-seller-messages": ["Reply to buyers", "Buyer questions land here. Quick replies win more sales."],
      "urride-availability": ["Go active to get bookings", "Passengers can only find and book you while you are active."],
      "area-sos": ["Emergency help in one tap", "Tap SOS for police, ambulance and fire numbers, and help nearby."],
      "area-live": ["See the traffic ahead", "Live routing shows clear, slow and heavy roads on your way, and finds a quicker one. You start with free distance."],
      "area-report": ["Tell others about the road", "Traffic, an accident or a closed road: one tap shows it to people near here."],
      "area-lock": ["Lock the map while you move", "Stops accidental taps and exits. The screen stays on until you unlock."],
      "area-focus": ["Focus on the map", "Hides the buttons so you see more map. The screen stays on."],
      "urride-open-booking": ["Book a ride from here", "Tap to send one ride request. Nearby operators see it and can accept."],
      "urmall-search": ["Find what you need", "Search products, meals, rooms and properties from sellers near you."],
      "urmall-messages": ["Chat with sellers", "Ask sellers about products and orders. Their replies arrive here."],
      "urmall-notifications": ["Your order updates", "Order progress, offers and important notices appear here."],
      "urmall-cart": ["Your cart", "Items you add wait here until you review and place your order."],
      "urmall-seller-notifications": ["Your business alerts", "Plan updates, reviews and important notices for your store appear here."],
      "urride-notifications": ["Your operator alerts", "New ride requests, trip updates and notices for your fleet appear here."],
      "urmall-photo-search": ["Search with a photo", "Take or choose a photo and KAI finds matching products from sellers near you."],
      "area-add-location": ["Add a place to the map", "Tap + to add a pickup point, shop, school or market. It is reviewed before others see it."],
      "kai-assistant": ["Meet KAI, your assistant", "Ask KAI to find products, rides or help with a form. Drag it anywhere."],
      "urride-auto-hours": ["Your hours, on automatic", "Tap the arrow to choose when you go online and offline each day. KunThai switches for you and lets you know."],
      "visibility-credits": ["Reach more people", "Visibility credits put your posts, products and services in front of more people. Tap here to earn, buy or send them."],
      "app-slide": ["Slide to move around", "Swipe left or right with one finger to go from one screen to the next."],
    },
  },
  fr: {
    ui: { gotIt: "Compris", hideAll: "Masquer les astuces", close: "Fermer l’astuce", tip: "Astuce" },
    cards: {
      "explore-create": ["Partagez votre première publication", "Touchez + pour publier du texte, des photos, des notes vocales ou des vidéos."],
      "urmall-register": ["Enregistrez votre entreprise gratuitement", "Ouvrez votre boutique UrMall, publiez vos articles et touchez les acheteurs proches."],
      "urride-register": ["Enregistrez votre véhicule gratuitement", "Ajoutez votre véhicule ou votre société de transport et recevez des réservations."],
      "urmall-seller-add": ["Ajoutez votre première annonce", "Les produits, plats ou biens ajoutés ici sont visibles par les acheteurs."],
      "urmall-seller-orders": ["Les nouvelles commandes arrivent ici", "Vérifiez chaque commande et mettez à jour son statut pour informer l’acheteur."],
      "urmall-seller-messages": ["Répondez aux acheteurs", "Les questions des acheteurs arrivent ici. Une réponse rapide aide à vendre."],
      "urride-availability": ["Passez actif pour être réservé", "Les passagers ne peuvent vous trouver et réserver que lorsque vous êtes actif."],
      "area-sos": ["L’aide d’urgence en un geste", "Touchez SOS pour les numéros police, ambulance, pompiers et l’aide proche."],
      "area-live": ["Voyez le trafic devant vous", "L’itinéraire en direct montre les routes libres, lentes ou chargées et en trouve une plus rapide. Vous commencez avec une distance gratuite."],
      "area-report": ["Prévenez les autres", "Bouchon, accident ou route fermée : un geste le montre aux personnes proches."],
      "area-lock": ["Verrouillez la carte en route", "Évite les touches et sorties accidentelles. L’écran reste allumé jusqu’au déverrouillage."],
      "area-focus": ["Concentrez-vous sur la carte", "Masque les boutons pour voir plus de carte. L’écran reste allumé."],
      "urride-open-booking": ["Réservez un trajet ici", "Touchez pour envoyer une demande de trajet. Les opérateurs proches la voient et peuvent l’accepter."],
      "urmall-search": ["Trouvez ce qu’il vous faut", "Cherchez des produits, des repas, des chambres et des biens chez les vendeurs proches."],
      "urmall-messages": ["Discutez avec les vendeurs", "Posez vos questions sur les produits et commandes. Les réponses arrivent ici."],
      "urmall-notifications": ["Suivi de vos commandes", "L’avancement des commandes, les offres et les avis importants apparaissent ici."],
      "urmall-cart": ["Votre panier", "Les articles ajoutés attendent ici jusqu’à ce que vous passiez commande."],
      "urmall-seller-notifications": ["Les alertes de votre entreprise", "Mises à jour de forfait, avis et notifications importantes de votre boutique apparaissent ici."],
      "urride-notifications": ["Vos alertes d’opérateur", "Nouvelles demandes de trajet, mises à jour et avis pour votre véhicule apparaissent ici."],
      "urmall-photo-search": ["Cherchez avec une photo", "Prenez ou choisissez une photo et KAI trouve des produits similaires chez les vendeurs proches."],
      "area-add-location": ["Ajoutez un lieu sur la carte", "Touchez + pour ajouter un point de prise en charge, une boutique, une école ou un marché. Il est vérifié avant d’être visible."],
      "kai-assistant": ["Voici KAI, votre assistant", "Demandez à KAI des produits, des trajets ou de l’aide pour un formulaire. Déplacez-le où vous voulez."],
      "urride-auto-hours": ["Vos horaires, en automatique", "Touchez la flèche pour choisir quand vous êtes en ligne et hors ligne chaque jour. KunThai s'en charge et vous prévient."],
      "visibility-credits": ["Touchez plus de monde", "Les crédits de visibilité montrent vos publications, produits et services à plus de personnes. Touchez ici pour en gagner, en acheter ou en envoyer."],
      "app-slide": ["Glissez pour vous déplacer", "Balayez vers la gauche ou la droite avec un doigt pour passer d'un écran à l'autre."],
    },
  },
  es: {
    ui: { gotIt: "Entendido", hideAll: "Ocultar consejos", close: "Cerrar consejo", tip: "Consejo" },
    cards: {
      "explore-create": ["Comparte tu primera publicación", "Toca + para publicar texto, fotos, notas de voz o videos en Explore."],
      "urmall-register": ["Registra tu negocio gratis", "Abre tu tienda en UrMall, publica lo que vendes y llega a compradores cercanos."],
      "urride-register": ["Registra tu vehículo gratis", "Añade tu vehículo o empresa de transporte y empieza a recibir reservas."],
      "urmall-seller-add": ["Añade tu primer anuncio", "Los productos, platos o inmuebles que añadas aquí los verán los compradores."],
      "urmall-seller-orders": ["Aquí llegan los pedidos", "Revisa cada pedido y actualiza su estado para mantener informado al comprador."],
      "urmall-seller-messages": ["Responde a los compradores", "Aquí llegan sus preguntas. Responder rápido ayuda a vender más."],
      "urride-availability": ["Actívate para recibir reservas", "Los pasajeros solo pueden encontrarte y reservarte mientras estás activo."],
      "area-sos": ["Ayuda de emergencia en un toque", "Toca SOS para ver números de policía, ambulancia, bomberos y ayuda cercana."],
      "area-live": ["Mira el tráfico por delante", "La ruta en vivo muestra calles libres, lentas y con mucho tráfico, y busca una más rápida. Empiezas con distancia gratis."],
      "area-report": ["Avisa a los demás", "Tráfico, un accidente o una vía cerrada: un toque lo muestra a la gente cercana."],
      "area-lock": ["Bloquea el mapa mientras avanzas", "Evita toques y salidas accidentales. La pantalla sigue encendida hasta desbloquear."],
      "area-focus": ["Céntrate en el mapa", "Oculta los botones para ver más mapa. La pantalla sigue encendida."],
      "urride-open-booking": ["Reserva un viaje desde aquí", "Toca para enviar una solicitud de viaje. Los operadores cercanos la ven y pueden aceptarla."],
      "urmall-search": ["Encuentra lo que necesitas", "Busca productos, comidas, habitaciones y propiedades de vendedores cercanos."],
      "urmall-messages": ["Chatea con vendedores", "Pregunta a los vendedores por productos y pedidos. Sus respuestas llegan aquí."],
      "urmall-notifications": ["Novedades de tus pedidos", "Aquí aparecen el avance de tus pedidos, ofertas y avisos importantes."],
      "urmall-cart": ["Tu carrito", "Lo que añades espera aquí hasta que revises y hagas tu pedido."],
      "urmall-seller-notifications": ["Alertas de tu negocio", "Aquí aparecen actualizaciones del plan, reseñas y avisos importantes de tu tienda."],
      "urride-notifications": ["Tus alertas de operador", "Aquí aparecen nuevas solicitudes de viaje, actualizaciones y avisos de tu vehículo."],
      "urmall-photo-search": ["Busca con una foto", "Toma o elige una foto y KAI encuentra productos similares de vendedores cercanos."],
      "area-add-location": ["Añade un lugar al mapa", "Toca + para añadir un punto de recogida, tienda, escuela o mercado. Se revisa antes de que otros lo vean."],
      "kai-assistant": ["Conoce a KAI, tu asistente", "Pide a KAI productos, viajes o ayuda con un formulario. Arrástralo donde quieras."],
      "urride-auto-hours": ["Tu horario, en automático", "Toca la flecha para elegir cuándo te conectas y te desconectas cada día. KunThai lo hace por ti y te avisa."],
      "visibility-credits": ["Llega a más personas", "Los créditos de visibilidad muestran tus publicaciones, productos y servicios a más personas. Toca aquí para ganar, comprar o enviar créditos."],
      "app-slide": ["Desliza para moverte", "Desliza a la izquierda o a la derecha con un dedo para pasar de una pantalla a otra."],
    },
  },
  ar: {
    ui: { gotIt: "فهمت", hideAll: "إخفاء كل النصائح", close: "إغلاق النصيحة", tip: "نصيحة" },
    cards: {
      "explore-create": ["شارك منشورك الأول", "اضغط + لنشر نص أو صور أو رسائل صوتية أو فيديو في Explore."],
      "urmall-register": ["سجّل نشاطك التجاري مجانًا", "افتح متجرك في UrMall واعرض ما تبيعه وتواصل مع المشترين القريبين."],
      "urride-register": ["سجّل مركبتك مجانًا", "أضف مركبتك أو شركة النقل الخاصة بك وابدأ في تلقي الحجوزات."],
      "urmall-seller-add": ["أضف أول إعلان لك", "المنتجات أو الوجبات أو العقارات التي تضيفها هنا تظهر للمشترين."],
      "urmall-seller-orders": ["الطلبات الجديدة تصل هنا", "راجع كل طلب وحدّث حالته ليبقى المشتري على اطلاع."],
      "urmall-seller-messages": ["رُد على المشترين", "أسئلة المشترين تصل هنا. الرد السريع يزيد مبيعاتك."],
      "urride-availability": ["فعّل حالتك لتتلقى الحجوزات", "لا يمكن للركاب العثور عليك أو حجزك إلا عندما تكون نشطًا."],
      "area-sos": ["مساعدة الطوارئ بلمسة واحدة", "اضغط SOS لأرقام الشرطة والإسعاف والإطفاء والمساعدة القريبة."],
      "area-live": ["شاهد حركة المرور أمامك", "يعرض المسار المباشر الطرق السالكة والبطيئة والمزدحمة، ويجد طريقًا أسرع. تبدأ بمسافة مجانية."],
      "area-report": ["أخبر الآخرين عن الطريق", "ازدحام أو حادث أو طريق مغلق: لمسة واحدة تُظهره للقريبين من هنا."],
      "area-lock": ["اقفل الخريطة أثناء تنقلك", "يمنع اللمسات والخروج غير المقصود. تبقى الشاشة مضاءة حتى تفتح القفل."],
      "area-focus": ["ركّز على الخريطة", "يخفي الأزرار لترى مساحة أكبر من الخريطة. تبقى الشاشة مضاءة."],
      "urride-open-booking": ["احجز رحلة من هنا", "اضغط لإرسال طلب رحلة واحد. يراه المشغلون القريبون ويمكنهم قبوله."],
      "urmall-search": ["اعثر على ما تحتاجه", "ابحث عن المنتجات والوجبات والغرف والعقارات لدى البائعين القريبين منك."],
      "urmall-messages": ["تحدّث مع البائعين", "اسأل البائعين عن المنتجات والطلبات. تصل ردودهم هنا."],
      "urmall-notifications": ["تحديثات طلباتك", "يظهر هنا تقدّم طلباتك والعروض والإشعارات المهمة."],
      "urmall-cart": ["سلة مشترياتك", "تنتظر هنا العناصر التي تضيفها حتى تراجع طلبك وترسله."],
      "urmall-seller-notifications": ["تنبيهات نشاطك التجاري", "تظهر هنا تحديثات الباقة والمراجعات والإشعارات المهمة لمتجرك."],
      "urride-notifications": ["تنبيهاتك كمشغّل", "تظهر هنا طلبات الرحلات الجديدة وتحديثات الرحلات والإشعارات الخاصة بمركبتك."],
      "urmall-photo-search": ["ابحث بصورة", "التقط صورة أو اخترها، وسيجد KAI منتجات مطابقة لدى البائعين القريبين منك."],
      "area-add-location": ["أضف مكانًا إلى الخريطة", "اضغط + لإضافة نقطة التقاء أو متجر أو مدرسة أو سوق. تتم مراجعته قبل أن يراه الآخرون."],
      "kai-assistant": ["تعرّف على KAI، مساعدك", "اطلب من KAI منتجات أو رحلات أو مساعدة في نموذج. اسحبه إلى أي مكان."],
      "urride-auto-hours": ["ساعاتك، تلقائيًا", "اضغط على السهم لاختيار وقت الاتصال وعدم الاتصال كل يوم. يتولى KunThai التبديل عنك ويخبرك."],
      "visibility-credits": ["اوصل إلى مزيد من الناس", "يعرض رصيد الظهور منشوراتك ومنتجاتك وخدماتك لعدد أكبر من الناس. اضغط هنا لكسبه أو شرائه أو إرساله."],
      "app-slide": ["اسحب للتنقل", "اسحب بإصبع واحد إلى اليسار أو اليمين للانتقال من شاشة إلى أخرى."],
    },
  },
  zh: {
    ui: { gotIt: "知道了", hideAll: "隐藏所有提示", close: "关闭提示", tip: "提示" },
    cards: {
      "explore-create": ["发布你的第一条动态", "点击 + 在 Explore 发布文字、照片、语音或视频。"],
      "urmall-register": ["免费注册你的企业", "开设你的 UrMall 店铺，上架商品，触达附近的买家。"],
      "urride-register": ["免费注册你的车辆", "添加你的车辆或运输公司，开始接收预订。"],
      "urmall-seller-add": ["添加你的第一个商品", "你在这里添加的商品、菜品或房源会展示给买家。"],
      "urmall-seller-orders": ["新订单会出现在这里", "查看每个订单并更新状态，让买家随时了解进度。"],
      "urmall-seller-messages": ["回复买家", "买家的提问会出现在这里。及时回复能促成更多交易。"],
      "urride-availability": ["切换为在线以接收预订", "只有在线时，乘客才能找到并预订你。"],
      "area-sos": ["一键紧急求助", "点击 SOS 查看报警、急救、消防电话及附近帮助。"],
      "area-live": ["查看前方路况", "实时路线会显示畅通、缓行和拥堵的路段，并为你找到更快的路。开始时有免费里程。"],
      "area-report": ["告诉大家路况", "堵车、事故或道路封闭：点一下，附近的人就能看到。"],
      "area-lock": ["移动时锁定地图", "防止误触和误退出。解锁前屏幕保持常亮。"],
      "area-focus": ["专注查看地图", "隐藏按钮以显示更多地图，屏幕保持常亮。"],
      "urride-open-booking": ["在这里预订行程", "点击发送一次用车请求，附近的运营者都能看到并接单。"],
      "urmall-search": ["找到你需要的", "搜索附近卖家的商品、餐食、房间和房产。"],
      "urmall-messages": ["与卖家聊天", "向卖家咨询商品和订单，他们的回复会出现在这里。"],
      "urmall-notifications": ["你的订单动态", "订单进度、优惠和重要通知会显示在这里。"],
      "urmall-cart": ["你的购物车", "加入的商品会保存在这里，直到你确认并下单。"],
      "urmall-seller-notifications": ["你的店铺通知", "套餐更新、评价和店铺的重要通知会显示在这里。"],
      "urride-notifications": ["你的运营者通知", "新的用车请求、行程更新和车辆通知会显示在这里。"],
      "urmall-photo-search": ["用照片搜索", "拍摄或选择一张照片，KAI 会从你附近的卖家中找到相似商品。"],
      "area-add-location": ["在地图上添加地点", "点按 + 添加上车点、商店、学校或市场。审核通过后其他人才能看到。"],
      "kai-assistant": ["认识你的助手 KAI", "让 KAI 帮你找商品、找车或填写表单。可拖动到任意位置。"],
      "urride-auto-hours": ["让上线时间自动运行", "点按箭头，选择每天上线和下线的时间。KunThai 会自动切换并通知您。"],
      "visibility-credits": ["让更多人看到您", "曝光积分会把您的帖子、商品和服务展示给更多人。点按此处赚取、购买或赠送积分。"],
      "app-slide": ["滑动即可切换", "用一根手指向左或向右滑动，即可切换到下一个页面。"],
    },
  },

  pt: {
    "ui": {
      "gotIt": "Entendi",
      "hideAll": "Ocultar todas as dicas",
      "close": "Fechar dica",
      "tip": "Dica"
    },
    "cards": {
      "explore-create": [
        "Compartilhe sua primeira postagem",
        "Toque em + para postar texto, fotos, notas de voz ou vídeos em Explore."
      ],
      "urmall-register": [
        "Cadastre sua empresa gratuitamente",
        "Abra sua loja UrMall, liste o que você vende e alcance compradores perto de você."
      ],
      "urride-register": [
        "Cadastre sua viagem gratuitamente",
        "Adicione o seu veículo ou empresa de transporte e comece a receber reservas."
      ],
      "urmall-seller-add": [
        "Adicione sua primeira listagem",
        "Os produtos, itens de menu ou propriedades que você adiciona aqui aparecem para os compradores."
      ],
      "urmall-seller-orders": [
        "Novos pedidos chegam aqui",
        "Verifique cada pedido e atualize seu status para que os compradores fiquem informados."
      ],
      "urmall-seller-messages": [
        "Responder aos compradores",
        "As perguntas do comprador chegam aqui. Respostas rápidas geram mais vendas."
      ],
      "urride-availability": [
        "Torne-se ativo para obter reservas",
        "Os passageiros só poderão encontrar e reservar você enquanto você estiver ativo."
      ],
      "area-sos": [
        "Ajuda de emergência com um toque",
        "Toque em SOS para obter números de polícia, ambulância e bombeiros e ajuda nas proximidades."
      ],
      "area-live": ["Veja o trânsito à frente", "A rota ao vivo mostra vias livres, lentas e congestionadas e encontra uma mais rápida. Você começa com distância grátis."],
      "area-report": ["Avise os outros sobre a via", "Trânsito, acidente ou via fechada: um toque mostra a quem está perto."],
      "area-lock": [
        "Bloqueie o mapa enquanto você se move",
        "Interrompe toques e saídas acidentais. A tela permanece ligada até você desbloquear."
      ],
      "area-focus": [
        "Concentre-se no mapa",
        "Oculta os botões para que você veja mais mapas. A tela permanece ligada."
      ],
      "urride-open-booking": ["Reserve uma viagem aqui", "Toque para enviar um pedido de viagem. Operadores próximos veem e podem aceitar."],
      "urmall-search": ["Encontre o que precisa", "Pesquise produtos, refeições, quartos e imóveis de vendedores perto de você."],
      "urmall-messages": ["Converse com vendedores", "Pergunte aos vendedores sobre produtos e pedidos. As respostas chegam aqui."],
      "urmall-notifications": ["Atualizações dos pedidos", "O andamento dos pedidos, ofertas e avisos importantes aparecem aqui."],
      "urmall-cart": ["Seu carrinho", "Os itens adicionados ficam aqui até você revisar e fazer o pedido."],
      "urmall-seller-notifications": ["Alertas do seu negócio", "Atualizações do plano, avaliações e avisos importantes da sua loja aparecem aqui."],
      "urride-notifications": ["Seus alertas de operador", "Novos pedidos de viagem, atualizações e avisos do seu veículo aparecem aqui."],
      "urmall-photo-search": ["Pesquise com uma foto", "Tire ou escolha uma foto e o KAI encontra produtos parecidos de vendedores perto de você."],
      "area-add-location": ["Adicione um local ao mapa", "Toque em + para adicionar um ponto de embarque, loja, escola ou mercado. Ele é revisado antes de outros verem."],
      "kai-assistant": [
        "Conheça KAI, seu assistente",
        "Peça a KAI para encontrar produtos, passeios ou ajuda com um formulário. Arraste-o para qualquer lugar."
      ],
      "urride-auto-hours": ["Seus horários, no automático", "Toque na seta para escolher quando ficar online e offline a cada dia. O KunThai faz isso por você e avisa."],
      "visibility-credits": ["Alcance mais pessoas", "Os créditos de visibilidade mostram suas publicações, produtos e serviços a mais pessoas. Toque aqui para ganhar, comprar ou enviar créditos."],
      "app-slide": ["Deslize para navegar", "Deslize para a esquerda ou para a direita com um dedo para passar de uma tela a outra."],
    }
  },

  hi: {
    "ui": {
      "gotIt": "समझ गया",
      "hideAll": "सभी युक्तियाँ छिपाएँ",
      "close": "टिप बंद करें",
      "tip": "युक्ति"
    },
    "cards": {
      "explore-create": [
        "अपनी पहली पोस्ट साझा करें",
        "Explore पर टेक्स्ट, फ़ोटो, वॉयस नोट्स या वीडियो पोस्ट करने के लिए + टैप करें।"
      ],
      "urmall-register": [
        "अपना व्यवसाय निःशुल्क पंजीकृत करें",
        "अपनी UrMall दुकान खोलें, आप जो बेचते हैं उसे सूचीबद्ध करें और अपने आस-पास के खरीदारों तक पहुंचें।"
      ],
      "urride-register": [
        "अपनी सवारी निःशुल्क पंजीकृत करें",
        "अपना वाहन या परिवहन कंपनी जोड़ें और बुकिंग प्राप्त करना शुरू करें।"
      ],
      "urmall-seller-add": [
        "अपनी पहली सूची जोड़ें",
        "आपके द्वारा यहां जोड़े गए उत्पाद, मेनू आइटम या गुण खरीदारों को दिखाई देते हैं।"
      ],
      "urmall-seller-orders": [
        "नए ऑर्डर यहां आते हैं",
        "प्रत्येक ऑर्डर की जांच करें और उसकी स्थिति अपडेट करें ताकि खरीदार सूचित रहें।"
      ],
      "urmall-seller-messages": [
        "खरीदारों को उत्तर दें",
        "खरीदार यहां जमीन पर सवाल उठाता है। त्वरित उत्तरों से अधिक बिक्री होती है।"
      ],
      "urride-availability": [
        "बुकिंग प्राप्त करने के लिए सक्रिय रहें",
        "यात्री आपको केवल तभी ढूंढ और बुक कर सकते हैं जब आप सक्रिय हों।"
      ],
      "area-sos": [
        "एक टैप में आपातकालीन सहायता",
        "पुलिस, एम्बुलेंस और अग्निशमन नंबरों और आस-पास की सहायता के लिए SOS पर टैप करें।"
      ],
      "area-live": ["आगे का ट्रैफ़िक देखें", "लाइव रूट आपके रास्ते में साफ़, धीमी और भारी ट्रैफ़िक वाली सड़कें दिखाता है और तेज़ रास्ता ढूँढता है। शुरुआत में दूरी मुफ़्त मिलती है।"],
      "area-report": ["दूसरों को सड़क का हाल बताएँ", "ट्रैफ़िक, दुर्घटना या बंद सड़क: एक टैप से आसपास के लोग देख लेते हैं।"],
      "area-lock": [
        "चलते समय मानचित्र को लॉक करें",
        "आकस्मिक नल बंद कर देता है और बाहर निकल जाता है। जब तक आप अनलॉक नहीं करते तब तक स्क्रीन चालू रहती है।"
      ],
      "area-focus": [
        "मानचित्र पर ध्यान दें",
        "बटन छुपाता है ताकि आप अधिक मानचित्र देख सकें। स्क्रीन चालू रहती है."
      ],
      "urride-open-booking": ["यहाँ से राइड बुक करें", "एक राइड अनुरोध भेजने के लिए टैप करें। पास के ऑपरेटर इसे देखकर स्वीकार कर सकते हैं।"],
      "urmall-search": ["जो चाहिए वह खोजें", "पास के विक्रेताओं के उत्पाद, भोजन, कमरे और संपत्तियाँ खोजें।"],
      "urmall-messages": ["विक्रेताओं से चैट करें", "उत्पादों और ऑर्डर के बारे में विक्रेताओं से पूछें। उनके जवाब यहाँ आते हैं।"],
      "urmall-notifications": ["आपके ऑर्डर अपडेट", "ऑर्डर की प्रगति, ऑफ़र और ज़रूरी सूचनाएँ यहाँ दिखती हैं।"],
      "urmall-cart": ["आपकी कार्ट", "जोड़े गए आइटम यहाँ रहते हैं, जब तक आप जाँचकर ऑर्डर न करें।"],
      "urmall-seller-notifications": ["आपके बिज़नेस अलर्ट", "प्लान अपडेट, रिव्यू और आपकी दुकान की ज़रूरी सूचनाएँ यहाँ दिखती हैं।"],
      "urride-notifications": ["आपके ऑपरेटर अलर्ट", "नए राइड अनुरोध, ट्रिप अपडेट और आपके वाहन की सूचनाएँ यहाँ दिखती हैं।"],
      "urmall-photo-search": ["फ़ोटो से खोजें", "फ़ोटो लें या चुनें, और KAI आपके पास के विक्रेताओं से मिलते-जुलते उत्पाद ढूँढेगा।"],
      "area-add-location": ["मानचित्र पर जगह जोड़ें", "पिकअप पॉइंट, दुकान, स्कूल या बाज़ार जोड़ने के लिए + दबाएँ। दूसरों को दिखने से पहले इसकी समीक्षा होती है।"],
      "kai-assistant": [
        "अपने सहायक KAI से मिलें",
        "उत्पादों, सवारी या फॉर्म में मदद ढूंढने के लिए KAI से पूछें। इसे कहीं भी खींचें."
      ],
      "urride-auto-hours": ["आपका समय, अपने आप", "तीर पर टैप करके चुनें कि हर दिन आप कब ऑनलाइन और ऑफ़लाइन हों। KunThai खुद बदलता है और आपको बताता है।"],
      "visibility-credits": ["ज़्यादा लोगों तक पहुँचें", "विज़िबिलिटी क्रेडिट आपकी पोस्ट, उत्पाद और सेवाएँ ज़्यादा लोगों को दिखाते हैं। क्रेडिट कमाने, खरीदने या भेजने के लिए यहाँ टैप करें।"],
      "app-slide": ["स्लाइड करके आगे बढ़ें", "एक स्क्रीन से दूसरी पर जाने के लिए एक उँगली से बाएँ या दाएँ स्वाइप करें।"],
    }
  },

  bn: {
    "ui": {
      "gotIt": "বুঝেছি",
      "hideAll": "সমস্ত টিপস লুকান",
      "close": "বন্ধ টিপ",
      "tip": "টিপ"
    },
    "cards": {
      "explore-create": [
        "আপনার প্রথম পোস্ট শেয়ার করুন",
        "Explore এ পাঠ্য, ফটো, ভয়েস নোট বা ভিডিও পোস্ট করতে + আলতো চাপুন।"
      ],
      "urmall-register": [
        "বিনামূল্যে আপনার ব্যবসা নিবন্ধন",
        "আপনার UrMall দোকান খুলুন, আপনি যা বিক্রি করেন তা তালিকাভুক্ত করুন এবং আপনার কাছাকাছি ক্রেতাদের কাছে পৌঁছান।"
      ],
      "urride-register": [
        "বিনামূল্যে আপনার রাইড নিবন্ধন",
        "আপনার গাড়ি বা পরিবহন কোম্পানি যোগ করুন এবং বুকিং পেতে শুরু করুন।"
      ],
      "urmall-seller-add": [
        "আপনার প্রথম তালিকা যোগ করুন",
        "পণ্য, মেনু আইটেম বা বৈশিষ্ট্য আপনি এখানে যোগ ক্রেতাদের প্রদর্শিত হবে."
      ],
      "urmall-seller-orders": [
        "নতুন অর্ডার এখানে আসে",
        "প্রতিটি অর্ডার চেক করুন এবং এর স্থিতি আপডেট করুন যাতে ক্রেতারা অবগত থাকেন।"
      ],
      "urmall-seller-messages": [
        "ক্রেতাদের উত্তর",
        "ক্রেতা প্রশ্ন জমি এখানে. দ্রুত উত্তর আরো বিক্রয় জয়."
      ],
      "urride-availability": [
        "বুকিং পেতে সক্রিয় যান",
        "আপনি সক্রিয় থাকাকালীনই যাত্রীরা আপনাকে খুঁজে পেতে এবং বুক করতে পারবেন।"
      ],
      "area-sos": [
        "এক ট্যাপে জরুরী সাহায্য",
        "পুলিশ, অ্যাম্বুলেন্স এবং ফায়ার নম্বর এবং কাছাকাছি সাহায্যের জন্য SOS এ আলতো চাপুন।"
      ],
      "area-live": ["সামনের যানজট দেখুন", "লাইভ রুট আপনার পথে ফাঁকা, ধীর ও ভারী যানজটের রাস্তা দেখায় এবং দ্রুততর পথ খুঁজে দেয়। শুরুতে বিনামূল্যে দূরত্ব পাবেন।"],
      "area-report": ["অন্যদের রাস্তার খবর জানান", "যানজট, দুর্ঘটনা বা বন্ধ রাস্তা: এক ট্যাপেই কাছের মানুষ দেখতে পান।"],
      "area-lock": [
        "আপনি সরানোর সময় মানচিত্র লক করুন",
        "দুর্ঘটনাজনিত ট্যাপ এবং প্রস্থান বন্ধ করে। আপনি আনলক না করা পর্যন্ত স্ক্রীন চালু থাকে।"
      ],
      "area-focus": [
        "মানচিত্রে ফোকাস করুন",
        "বোতামগুলি লুকিয়ে রাখে যাতে আপনি আরও মানচিত্র দেখতে পান৷ স্ক্রিন অন থাকে।"
      ],
      "urride-open-booking": ["এখান থেকে রাইড বুক করুন", "একটি রাইড অনুরোধ পাঠাতে ট্যাপ করুন। কাছের অপারেটররা এটি দেখে গ্রহণ করতে পারেন।"],
      "urmall-search": ["যা দরকার খুঁজে নিন", "কাছের বিক্রেতাদের পণ্য, খাবার, রুম ও সম্পত্তি খুঁজুন।"],
      "urmall-messages": ["বিক্রেতাদের সাথে চ্যাট করুন", "পণ্য ও অর্ডার নিয়ে বিক্রেতাদের জিজ্ঞাসা করুন। তাদের উত্তর এখানে আসে।"],
      "urmall-notifications": ["আপনার অর্ডারের আপডেট", "অর্ডারের অগ্রগতি, অফার ও গুরুত্বপূর্ণ নোটিশ এখানে দেখা যায়।"],
      "urmall-cart": ["আপনার কার্ট", "যোগ করা আইটেম এখানে থাকে, যতক্ষণ না আপনি দেখে অর্ডার দেন।"],
      "urmall-seller-notifications": ["আপনার ব্যবসার সতর্কতা", "প্ল্যান আপডেট, রিভিউ ও আপনার দোকানের গুরুত্বপূর্ণ নোটিশ এখানে দেখা যায়।"],
      "urride-notifications": ["আপনার অপারেটর সতর্কতা", "নতুন রাইড অনুরোধ, ট্রিপ আপডেট ও আপনার গাড়ির নোটিশ এখানে দেখা যায়।"],
      "urmall-photo-search": ["ছবি দিয়ে খুঁজুন", "একটি ছবি তুলুন বা বেছে নিন, KAI আপনার কাছের বিক্রেতাদের থেকে মিলে যাওয়া পণ্য খুঁজে দেবে।"],
      "area-add-location": ["মানচিত্রে একটি জায়গা যোগ করুন", "পিকআপ পয়েন্ট, দোকান, স্কুল বা বাজার যোগ করতে + চাপুন। অন্যরা দেখার আগে এটি পর্যালোচনা করা হয়।"],
      "kai-assistant": [
        "আপনার সহকারী KAI এর সাথে দেখা করুন",
        "পণ্য, রাইড বা একটি ফর্মের সাহায্যের জন্য KAI কে জিজ্ঞাসা করুন। যে কোন জায়গায় টেনে আনুন।"
      ],
      "urride-auto-hours": ["আপনার সময়, স্বয়ংক্রিয়ভাবে", "তীর চিহ্নে ট্যাপ করে বেছে নিন প্রতিদিন কখন অনলাইন ও অফলাইন হবেন। KunThai নিজেই বদলে দেয় এবং আপনাকে জানায়।"],
      "visibility-credits": ["আরও মানুষের কাছে পৌঁছান", "ভিজিবিলিটি ক্রেডিট আপনার পোস্ট, পণ্য ও সেবা আরও মানুষকে দেখায়। ক্রেডিট অর্জন করতে, কিনতে বা পাঠাতে এখানে ট্যাপ করুন।"],
      "app-slide": ["স্লাইড করে ঘুরে দেখুন", "এক স্ক্রিন থেকে অন্য স্ক্রিনে যেতে এক আঙুলে বাঁয়ে বা ডানে সোয়াইপ করুন।"],
    }
  },

  id: {
    "ui": {
      "gotIt": "Mengerti",
      "hideAll": "Sembunyikan semua tip",
      "close": "Tutup tip",
      "tip": "Tip"
    },
    "cards": {
      "explore-create": [
        "Bagikan postingan pertama Anda",
        "Ketuk + untuk memposting teks, foto, catatan suara, atau video ke Explore."
      ],
      "urmall-register": [
        "Daftarkan bisnis Anda secara gratis",
        "Buka toko UrMall Anda, daftarkan apa yang Anda jual dan jangkau pembeli di dekat Anda."
      ],
      "urride-register": [
        "Daftarkan perjalanan Anda secara gratis",
        "Tambahkan kendaraan atau perusahaan transportasi Anda dan mulailah mendapatkan pemesanan."
      ],
      "urmall-seller-add": [
        "Tambahkan daftar pertama Anda",
        "Produk, item menu, atau properti yang Anda tambahkan di sini akan ditampilkan kepada pembeli."
      ],
      "urmall-seller-orders": [
        "Pesanan baru tiba di sini",
        "Periksa setiap pesanan dan perbarui statusnya agar pembeli tetap mendapat informasi."
      ],
      "urmall-seller-messages": [
        "Balas ke pembeli",
        "Pertanyaan pembeli muncul di sini. Balasan cepat memenangkan lebih banyak penjualan."
      ],
      "urride-availability": [
        "Aktiflah untuk mendapatkan pemesanan",
        "Penumpang hanya dapat menemukan dan memesan Anda saat Anda aktif."
      ],
      "area-sos": [
        "Bantuan darurat dalam satu ketukan",
        "Ketuk SOS untuk nomor polisi, ambulans, dan pemadam kebakaran, serta bantuan di sekitar."
      ],
      "area-live": ["Lihat lalu lintas di depan", "Rute langsung menunjukkan jalan lancar, lambat, dan macet, serta mencari jalan yang lebih cepat. Anda mulai dengan jarak gratis."],
      "area-report": ["Beri tahu orang lain tentang jalan", "Macet, kecelakaan, atau jalan ditutup: satu ketukan menunjukkannya kepada orang di sekitar sini."],
      "area-lock": [
        "Kunci peta saat Anda bergerak",
        "Menghentikan ketukan dan keluar yang tidak disengaja. Layar tetap menyala hingga Anda membuka kuncinya."
      ],
      "area-focus": [
        "Fokus pada peta",
        "Menyembunyikan tombol sehingga Anda melihat lebih banyak peta. Layar tetap menyala."
      ],
      "urride-open-booking": ["Pesan perjalanan dari sini", "Ketuk untuk mengirim satu permintaan perjalanan. Operator terdekat melihatnya dan dapat menerimanya."],
      "urmall-search": ["Temukan yang Anda butuhkan", "Cari produk, makanan, kamar, dan properti dari penjual di dekat Anda."],
      "urmall-messages": ["Chat dengan penjual", "Tanyakan produk dan pesanan kepada penjual. Balasan mereka masuk di sini."],
      "urmall-notifications": ["Kabar pesanan Anda", "Perkembangan pesanan, penawaran, dan pemberitahuan penting muncul di sini."],
      "urmall-cart": ["Keranjang Anda", "Barang yang Anda tambahkan menunggu di sini sampai Anda memesan."],
      "urmall-seller-notifications": ["Notifikasi bisnis Anda", "Pembaruan paket, ulasan, dan pemberitahuan penting toko Anda muncul di sini."],
      "urride-notifications": ["Notifikasi operator Anda", "Permintaan perjalanan baru, pembaruan perjalanan, dan pemberitahuan armada muncul di sini."],
      "urmall-photo-search": ["Cari dengan foto", "Ambil atau pilih foto, lalu KAI menemukan produk serupa dari penjual di dekat Anda."],
      "area-add-location": ["Tambahkan tempat ke peta", "Ketuk + untuk menambahkan titik jemput, toko, sekolah, atau pasar. Tempat ini ditinjau sebelum terlihat orang lain."],
      "kai-assistant": [
        "Temui KAI, asisten Anda",
        "Minta KAI untuk menemukan produk, wahana, atau bantuan terkait formulir. Seret ke mana saja."
      ],
      "urride-auto-hours": ["Jam Anda, otomatis", "Ketuk panah untuk memilih kapan Anda online dan offline setiap hari. KunThai mengaturnya dan memberi tahu Anda."],
      "visibility-credits": ["Jangkau lebih banyak orang", "Kredit Visibilitas menampilkan postingan, produk, dan layanan Anda ke lebih banyak orang. Ketuk di sini untuk mendapatkan, membeli, atau mengirimnya."],
      "app-slide": ["Geser untuk berpindah", "Usap ke kiri atau ke kanan dengan satu jari untuk pindah dari satu layar ke layar lain."],
    }
  },

  ur: {
    "ui": {
      "gotIt": "سمجھ گیا",
      "hideAll": "تمام نکات چھپائیں۔",
      "close": "ٹپ بند کریں۔",
      "tip": "ٹپ"
    },
    "cards": {
      "explore-create": [
        "اپنی پہلی پوسٹ شیئر کریں۔",
        "Explore پر متن، تصاویر، صوتی نوٹ یا ویڈیوز پوسٹ کرنے کے لیے + کو تھپتھپائیں۔"
      ],
      "urmall-register": [
        "اپنے کاروبار کو مفت میں رجسٹر کریں۔",
        "اپنی UrMall دکان کھولیں، جو کچھ آپ بیچتے ہیں اس کی فہرست بنائیں اور اپنے قریب خریداروں تک پہنچیں۔"
      ],
      "urride-register": [
        "اپنی سواری کو مفت میں رجسٹر کریں۔",
        "اپنی گاڑی یا ٹرانسپورٹ کمپنی شامل کریں اور بکنگ حاصل کرنا شروع کریں۔"
      ],
      "urmall-seller-add": [
        "اپنی پہلی فہرست شامل کریں۔",
        "پروڈکٹس، مینو آئٹمز یا پراپرٹیز جو آپ یہاں شامل کرتے ہیں خریداروں کو دکھائی دیتے ہیں۔"
      ],
      "urmall-seller-orders": [
        "یہاں نئے آرڈر آتے ہیں۔",
        "ہر آرڈر کو چیک کریں اور اس کی حیثیت کو اپ ڈیٹ کریں تاکہ خریدار باخبر رہیں۔"
      ],
      "urmall-seller-messages": [
        "خریداروں کو جواب دیں۔",
        "خریدار کے سوالات یہاں اترتے ہیں۔ فوری جوابات مزید فروخت جیتتے ہیں۔"
      ],
      "urride-availability": [
        "بکنگ حاصل کرنے کے لیے متحرک رہیں",
        "مسافر صرف آپ کو تلاش اور بک کر سکتے ہیں جب آپ متحرک ہوں۔"
      ],
      "area-sos": [
        "ایک نل میں ہنگامی مدد",
        "پولیس، ایمبولینس اور فائر نمبرز کے لیے SOS کو تھپتھپائیں، اور قریبی مدد کریں۔"
      ],
      "area-live": ["آگے کا ٹریفک دیکھیں", "لائیو روٹ آپ کے راستے میں صاف، سست اور بھاری ٹریفک والی سڑکیں دکھاتا ہے اور تیز تر راستہ ڈھونڈتا ہے۔ شروع میں مفت فاصلہ ملتا ہے۔"],
      "area-report": ["دوسروں کو سڑک کا حال بتائیں", "ٹریفک، حادثہ یا بند سڑک: ایک ٹیپ سے آس پاس کے لوگ دیکھ لیتے ہیں۔"],
      "area-lock": [
        "جب آپ حرکت کرتے ہو تو نقشہ کو مقفل کریں۔",
        "حادثاتی نلکوں اور باہر نکلنے کو روکتا ہے۔ اسکرین اس وقت تک آن رہتی ہے جب تک آپ غیر مقفل نہ کریں۔"
      ],
      "area-focus": [
        "نقشے پر توجہ مرکوز کریں۔",
        "بٹنوں کو چھپاتا ہے تاکہ آپ مزید نقشہ دیکھیں۔ سکرین آن رہتی ہے۔"
      ],
      "urride-open-booking": ["یہاں سے سواری بک کریں", "ایک سواری کی درخواست بھیجنے کے لیے ٹیپ کریں۔ قریبی آپریٹرز اسے دیکھ کر قبول کر سکتے ہیں۔"],
      "urmall-search": ["جو چاہیے وہ تلاش کریں", "قریبی فروخت کنندگان کی مصنوعات، کھانے، کمرے اور جائیدادیں تلاش کریں۔"],
      "urmall-messages": ["فروخت کنندگان سے بات کریں", "مصنوعات اور آرڈرز کے بارے میں فروخت کنندگان سے پوچھیں۔ ان کے جواب یہاں آتے ہیں۔"],
      "urmall-notifications": ["آپ کے آرڈر اپ ڈیٹس", "آرڈر کی پیش رفت، آفرز اور اہم نوٹس یہاں نظر آتے ہیں۔"],
      "urmall-cart": ["آپ کی کارٹ", "شامل کی گئی اشیاء یہاں رہتی ہیں جب تک آپ دیکھ کر آرڈر نہ دیں۔"],
      "urmall-seller-notifications": ["آپ کے کاروبار کے الرٹس", "پلان اپ ڈیٹس، ریویوز اور آپ کی دکان کے اہم نوٹس یہاں نظر آتے ہیں۔"],
      "urride-notifications": ["آپ کے آپریٹر الرٹس", "نئی سواری کی درخواستیں، ٹرپ اپ ڈیٹس اور آپ کی گاڑی کے نوٹس یہاں نظر آتے ہیں۔"],
      "urmall-photo-search": ["تصویر سے تلاش کریں", "تصویر لیں یا منتخب کریں، اور KAI آپ کے قریب کے فروخت کنندگان سے ملتی جلتی مصنوعات تلاش کرے گا۔"],
      "area-add-location": ["نقشے پر جگہ شامل کریں", "پک اپ پوائنٹ، دکان، اسکول یا بازار شامل کرنے کے لیے + دبائیں۔ دوسروں کو دکھنے سے پہلے اس کا جائزہ لیا جاتا ہے۔"],
      "kai-assistant": [
        "اپنے معاون، KAI سے ملیں۔",
        "KAI سے مصنوعات، سواری تلاش کرنے یا فارم میں مدد کے لیے کہیں۔ اسے کہیں بھی گھسیٹیں۔"
      ],
      "urride-auto-hours": ["آپ کے اوقات، خودکار", "تیر پر ٹیپ کر کے چنیں کہ ہر روز آپ کب آن لائن اور آف لائن ہوں۔ KunThai خود بدلتا ہے اور آپ کو بتاتا ہے۔"],
      "visibility-credits": ["زیادہ لوگوں تک پہنچیں", "ویزیبلٹی کریڈٹس آپ کی پوسٹس، مصنوعات اور خدمات زیادہ لوگوں کو دکھاتے ہیں۔ کریڈٹس کمانے، خریدنے یا بھیجنے کے لیے یہاں ٹیپ کریں۔"],
      "app-slide": ["سلائیڈ کر کے آگے بڑھیں", "ایک اسکرین سے دوسری پر جانے کے لیے ایک انگلی سے بائیں یا دائیں سوائپ کریں۔"],
    }
  },

  ru: {
    "ui": {
      "gotIt": "понял",
      "hideAll": "Скрыть все советы",
      "close": "Закрыть совет",
      "tip": "Совет"
    },
    "cards": {
      "explore-create": [
        "Поделитесь своим первым постом",
        "Нажмите +, чтобы опубликовать текст, фотографии, голосовые заметки или видео на Explore."
      ],
      "urmall-register": [
        "Зарегистрируйте свой бизнес бесплатно",
        "Откройте свой магазин UrMall, перечислите то, что вы продаете, и привлеките покупателей рядом с вами."
      ],
      "urride-register": [
        "Зарегистрируйте поездку бесплатно",
        "Добавьте свой автомобиль или транспортную компанию и начните получать заказы."
      ],
      "urmall-seller-add": [
        "Добавьте свое первое объявление",
        "Продукты, пункты меню или свойства, которые вы добавляете сюда, отображаются покупателям."
      ],
      "urmall-seller-orders": [
        "Сюда поступают новые заказы",
        "Проверяйте каждый заказ и обновляйте его статус, чтобы покупатели оставались в курсе."
      ],
      "urmall-seller-messages": [
        "Ответ покупателям",
        "Вопросы покупателя попадают сюда. Быстрые ответы приносят больше продаж."
      ],
      "urride-availability": [
        "Будьте активны, чтобы получать заказы",
        "Пассажиры могут найти и забронировать вас только пока вы активны."
      ],
      "area-sos": [
        "Скорая помощь в одно касание",
        "Нажмите SOS, чтобы узнать номера полиции, скорой помощи и пожарных, а также помощь поблизости."
      ],
      "area-live": ["Смотрите пробки впереди", "Живой маршрут показывает свободные, медленные и загруженные дороги и находит путь быстрее. Вначале вы получаете бесплатное расстояние."],
      "area-report": ["Расскажите о дороге другим", "Пробка, авария или закрытая дорога: одно нажатие — и это видят люди рядом."],
      "area-lock": [
        "Блокируйте карту во время движения",
        "Останавливает случайные нажатия и выходы. Экран будет гореть до тех пор, пока вы его не разблокируете."
      ],
      "area-focus": [
        "Ориентируйтесь на карту",
        "Скрывает кнопки, чтобы вы могли видеть больше карты. Экран остается включенным."
      ],
      "urride-open-booking": ["Закажите поездку здесь", "Нажмите, чтобы отправить один запрос на поездку. Ближайшие операторы увидят его и смогут принять."],
      "urmall-search": ["Найдите то, что нужно", "Ищите товары, еду, комнаты и недвижимость у продавцов рядом с вами."],
      "urmall-messages": ["Пишите продавцам", "Спрашивайте продавцов о товарах и заказах. Их ответы приходят сюда."],
      "urmall-notifications": ["Обновления заказов", "Здесь появляются статус заказов, предложения и важные уведомления."],
      "urmall-cart": ["Ваша корзина", "Добавленные товары ждут здесь, пока вы не оформите заказ."],
      "urmall-seller-notifications": ["Уведомления вашего бизнеса", "Здесь появляются обновления тарифа, отзывы и важные уведомления вашего магазина."],
      "urride-notifications": ["Ваши уведомления оператора", "Здесь появляются новые заказы поездок, обновления и уведомления по вашему транспорту."],
      "urmall-photo-search": ["Поиск по фото", "Сделайте или выберите фото, и KAI найдёт похожие товары у продавцов рядом с вами."],
      "area-add-location": ["Добавьте место на карту", "Нажмите +, чтобы добавить точку посадки, магазин, школу или рынок. Место проверяется, прежде чем его увидят другие."],
      "kai-assistant": [
        "Знакомьтесь, KAI, ваш помощник",
        "Попросите KAI найти продукты, аттракционы или помочь с формой. Перетащите его куда угодно."
      ],
      "urride-auto-hours": ["Ваши часы — автоматически", "Нажмите стрелку и выберите, когда каждый день быть онлайн и офлайн. KunThai переключит сам и сообщит вам."],
      "visibility-credits": ["Охватите больше людей", "Кредиты видимости показывают ваши публикации, товары и услуги большему числу людей. Нажмите здесь, чтобы заработать, купить или отправить их."],
      "app-slide": ["Листайте экраны пальцем", "Проведите одним пальцем влево или вправо, чтобы перейти с одного экрана на другой."],
    }
  },


  ja: {
    "ui": {
      "gotIt": "わかりました",
      "hideAll": "すべてのヒントを非表示にする",
      "close": "先端を閉じる",
      "tip": "ヒント"
    },
    "cards": {
      "explore-create": [
        "最初の投稿を共有する",
        "+ をタップして、テキスト、写真、音声メモ、またはビデオを Explore に投稿します。"
      ],
      "urmall-register": [
        "ビジネスを無料で登録",
        "UrMall ショップを開き、販売する商品をリストし、近くの購入者に連絡します。"
      ],
      "urride-register": [
        "配車を無料で登録",
        "車両または運送会社を追加して予約を開始してください。"
      ],
      "urmall-seller-add": [
        "最初のリストを追加する",
        "ここに追加した製品、メニュー項目、またはプロパティが購入者に表示されます。"
      ],
      "urmall-seller-orders": [
        "新しい注文はここに到着します",
        "各注文を確認してステータスを更新し、購入者に常に最新情報を提供します。"
      ],
      "urmall-seller-messages": [
        "購入者への返信",
        "購入者の質問がここに集まります。迅速な返信により、より多くの売上が得られます。"
      ],
      "urride-availability": [
        "積極的に行動して予約を獲得しましょう",
        "乗客はあなたがアクティブな間のみあなたを見つけて予約できます。"
      ],
      "area-sos": [
        "ワンタップで緊急支援",
        "SOS をタップすると、警察、救急車、消防車の番号が表示され、近くの助けが表示されます。"
      ],
      "area-live": ["この先の交通状況を確認", "ライブルートは、空いている道・ゆっくりの道・渋滞の道を表示し、より早い道を探します。最初に無料の距離が付いています。"],
      "area-report": ["道路の状況をみんなに知らせる", "渋滞、事故、通行止め。1回のタップで近くの人に伝わります。"],
      "area-lock": [
        "移動中はマップをロックする",
        "誤ってタップして終了するのを防ぎます。ロックを解除するまで画面は点灯したままになります。"
      ],
      "area-focus": [
        "地図に注目してください",
        "ボタンを非表示にして、より多くの地図を表示します。画面はオンのままです。"
      ],
      "urride-open-booking": ["ここから乗車を予約", "タップして乗車リクエストを1件送信。近くのオペレーターが確認して受け付けます。"],
      "urmall-search": ["必要なものを探す", "近くの販売者の商品、食事、部屋、物件を検索できます。"],
      "urmall-messages": ["販売者とチャット", "商品や注文について販売者に質問できます。返信はここに届きます。"],
      "urmall-notifications": ["注文のお知らせ", "注文の進行状況、特典、重要なお知らせがここに表示されます。"],
      "urmall-cart": ["カート", "追加した商品は、確認して注文するまでここに保存されます。"],
      "urmall-seller-notifications": ["ビジネスのお知らせ", "プランの更新、レビュー、ストアの重要なお知らせがここに表示されます。"],
      "urride-notifications": ["オペレーターのお知らせ", "新しい乗車リクエスト、運行の更新、車両のお知らせがここに表示されます。"],
      "urmall-photo-search": ["写真で検索", "写真を撮るか選ぶと、KAIが近くの販売者から似た商品を見つけます。"],
      "area-add-location": ["地図に場所を追加", "+ をタップして乗車場所、店舗、学校、市場を追加します。ほかの人に表示される前に確認されます。"],
      "kai-assistant": [
        "あなたのアシスタント、KAI をご紹介します",
        "製品、乗り物を検索したり、フォームに関するサポートを依頼したりする場合は、KAI に依頼してください。任意の場所にドラッグします。"
      ],
      "urride-auto-hours": ["オンライン時間を自動に", "矢印をタップして、毎日のオンラインとオフラインの時間を選べます。KunThaiが自動で切り替えてお知らせします。"],
      "visibility-credits": ["もっと多くの人に届ける", "表示クレジットを使うと、投稿・商品・サービスがより多くの人に表示されます。獲得、購入、送付はここをタップ。"],
      "app-slide": ["スライドして移動", "指1本で左右にスワイプすると、次の画面へ移動できます。"],
    }
  },

  mr: {
    "ui": {
      "gotIt": "समजले",
      "hideAll": "सर्व टिपा लपवा",
      "close": "टीप बंद करा",
      "tip": "टीप"
    },
    "cards": {
      "explore-create": [
        "तुमची पहिली पोस्ट शेअर करा",
        "Explore वर मजकूर, फोटो, व्हॉइस नोट्स किंवा व्हिडिओ पोस्ट करण्यासाठी + वर टॅप करा."
      ],
      "urmall-register": [
        "तुमचा व्यवसाय विनामूल्य नोंदणी करा",
        "तुमचे UrMall दुकान उघडा, तुम्ही काय विकता याची यादी करा आणि तुमच्या जवळच्या खरेदीदारांपर्यंत पोहोचा."
      ],
      "urride-register": [
        "तुमची राइड मोफत नोंदणी करा",
        "तुमचे वाहन किंवा वाहतूक कंपनी जोडा आणि बुकिंग मिळवणे सुरू करा."
      ],
      "urmall-seller-add": [
        "तुमची पहिली सूची जोडा",
        "तुम्ही येथे जोडलेली उत्पादने, मेनू आयटम किंवा गुणधर्म खरेदीदारांना दिसतात."
      ],
      "urmall-seller-orders": [
        "नवीन ऑर्डर येथे येतात",
        "प्रत्येक ऑर्डर तपासा आणि त्याची स्थिती अद्यतनित करा जेणेकरुन खरेदीदार सूचित राहतील."
      ],
      "urmall-seller-messages": [
        "खरेदीदारांना उत्तर द्या",
        "खरेदीदार प्रश्न येथे जमीन. द्रुत प्रत्युत्तरे अधिक विक्री जिंकतात."
      ],
      "urride-availability": [
        "बुकिंग मिळवण्यासाठी सक्रिय व्हा",
        "तुम्ही सक्रिय असतानाच प्रवासी तुम्हाला शोधू आणि बुक करू शकतात."
      ],
      "area-sos": [
        "एका टॅपमध्ये आपत्कालीन मदत",
        "पोलीस, रुग्णवाहिका आणि अग्निशमन क्रमांक आणि जवळपासच्या मदतीसाठी SOS वर टॅप करा."
      ],
      "area-live": ["पुढची वाहतूक पाहा", "लाइव्ह मार्ग तुमच्या वाटेवरील मोकळे, संथ आणि जास्त गर्दीचे रस्ते दाखवतो आणि अधिक जलद रस्ता शोधतो. सुरुवातीला मोफत अंतर मिळते."],
      "area-report": ["इतरांना रस्त्याबद्दल कळवा", "वाहतूक कोंडी, अपघात किंवा बंद रस्ता: एका टॅपने जवळच्या लोकांना दिसते."],
      "area-lock": [
        "तुम्ही हलवत असताना नकाशा लॉक करा",
        "अपघाती नळ आणि बाहेर पडणे थांबवते. तुम्ही अनलॉक करेपर्यंत स्क्रीन चालू राहते."
      ],
      "area-focus": [
        "नकाशावर लक्ष केंद्रित करा",
        "बटणे लपवते जेणेकरून तुम्हाला अधिक नकाशा दिसेल. स्क्रीन चालू राहते."
      ],
      "urride-open-booking": ["इथून राइड बुक करा", "एक राइड विनंती पाठवण्यासाठी टॅप करा. जवळचे ऑपरेटर ती पाहून स्वीकारू शकतात."],
      "urmall-search": ["हवे ते शोधा", "जवळच्या विक्रेत्यांची उत्पादने, जेवण, खोल्या आणि मालमत्ता शोधा."],
      "urmall-messages": ["विक्रेत्यांशी चॅट करा", "उत्पादने आणि ऑर्डरबद्दल विक्रेत्यांना विचारा. त्यांची उत्तरे इथे येतात."],
      "urmall-notifications": ["तुमच्या ऑर्डरचे अपडेट", "ऑर्डरची प्रगती, ऑफर आणि महत्त्वाच्या सूचना इथे दिसतात."],
      "urmall-cart": ["तुमची कार्ट", "जोडलेल्या वस्तू तुम्ही तपासून ऑर्डर करेपर्यंत इथे राहतात."],
      "urmall-seller-notifications": ["तुमच्या व्यवसायाच्या सूचना", "प्लॅन अपडेट, रिव्ह्यू आणि तुमच्या दुकानाच्या महत्त्वाच्या सूचना इथे दिसतात."],
      "urride-notifications": ["तुमच्या ऑपरेटर सूचना", "नवीन राइड विनंत्या, ट्रिप अपडेट आणि तुमच्या वाहनाच्या सूचना इथे दिसतात."],
      "urmall-photo-search": ["फोटोने शोधा", "फोटो काढा किंवा निवडा, आणि KAI तुमच्या जवळच्या विक्रेत्यांकडील जुळणारी उत्पादने शोधेल."],
      "area-add-location": ["नकाशावर ठिकाण जोडा", "पिकअप पॉइंट, दुकान, शाळा किंवा बाजार जोडण्यासाठी + दाबा. इतरांना दिसण्यापूर्वी त्याचे पुनरावलोकन होते."],
      "kai-assistant": [
        "तुमचा सहाय्यक KAI ला भेटा",
        "KAI ला उत्पादने, राइड शोधण्यासाठी किंवा फॉर्ममध्ये मदत करण्यासाठी विचारा. ते कुठेही ड्रॅग करा."
      ],
      "urride-auto-hours": ["तुमची वेळ, आपोआप", "दररोज केव्हा ऑनलाइन आणि ऑफलाइन व्हायचे ते निवडण्यासाठी बाणावर टॅप करा. KunThai स्वतः बदलते आणि तुम्हाला कळवते."],
      "visibility-credits": ["अधिक लोकांपर्यंत पोहोचा", "व्हिजिबिलिटी क्रेडिट तुमच्या पोस्ट, उत्पादने आणि सेवा अधिक लोकांना दाखवतात. क्रेडिट मिळवण्यासाठी, विकत घेण्यासाठी किंवा पाठवण्यासाठी येथे टॅप करा."],
      "app-slide": ["स्लाइड करून पुढे जा", "एका स्क्रीनवरून दुसऱ्या स्क्रीनवर जाण्यासाठी एका बोटाने डावीकडे किंवा उजवीकडे स्वाइप करा."],
    }
  },

  vi: {
    "ui": {
      "gotIt": "Hiểu rồi",
      "hideAll": "Ẩn tất cả mẹo",
      "close": "Đóng mẹo",
      "tip": "Mẹo"
    },
    "cards": {
      "explore-create": [
        "Chia sẻ bài viết đầu tiên của bạn",
        "Nhấn + để đăng văn bản, ảnh, ghi chú thoại hoặc video lên Explore."
      ],
      "urmall-register": [
        "Đăng ký doanh nghiệp của bạn miễn phí",
        "Mở cửa hàng UrMall của bạn, liệt kê những mặt hàng bạn bán và tiếp cận những người mua ở gần bạn."
      ],
      "urride-register": [
        "Đăng ký chuyến đi của bạn miễn phí",
        "Thêm phương tiện hoặc công ty vận tải của bạn và bắt đầu nhận đặt chỗ."
      ],
      "urmall-seller-add": [
        "Thêm danh sách đầu tiên của bạn",
        "Sản phẩm, mục menu hoặc thuộc tính bạn thêm vào đây sẽ hiển thị với người mua."
      ],
      "urmall-seller-orders": [
        "Đơn đặt hàng mới đến đây",
        "Kiểm tra từng đơn hàng và cập nhật trạng thái của nó để người mua luôn được thông báo."
      ],
      "urmall-seller-messages": [
        "Trả lời người mua",
        "Người mua thắc mắc đất ở đây. Trả lời nhanh sẽ giành được nhiều doanh số hơn."
      ],
      "urride-availability": [
        "Hãy chủ động để nhận đặt chỗ",
        "Hành khách chỉ có thể tìm và đặt chỗ cho bạn khi bạn đang hoạt động."
      ],
      "area-sos": [
        "Trợ giúp khẩn cấp chỉ bằng một cú chạm",
        "Nhấn vào SOS để biết số điện thoại của cảnh sát, xe cứu thương và cứu hỏa cũng như sự trợ giúp ở gần."
      ],
      "area-live": ["Xem giao thông phía trước", "Tuyến đường trực tiếp cho thấy đoạn thông thoáng, chậm và kẹt xe, đồng thời tìm đường nhanh hơn. Bạn bắt đầu với quãng đường miễn phí."],
      "area-report": ["Báo cho người khác về đường", "Kẹt xe, tai nạn hoặc đường bị chặn: chạm một lần để người gần đây thấy."],
      "area-lock": [
        "Khóa bản đồ trong khi bạn di chuyển",
        "Dừng các thao tác chạm và thoát vô tình. Màn hình vẫn sáng cho đến khi bạn mở khóa."
      ],
      "area-focus": [
        "Tập trung vào bản đồ",
        "Ẩn các nút để bạn xem thêm bản đồ. Màn hình vẫn bật."
      ],
      "urride-open-booking": ["Đặt chuyến đi từ đây", "Chạm để gửi một yêu cầu chuyến đi. Các nhà vận hành gần bạn sẽ thấy và có thể nhận."],
      "urmall-search": ["Tìm thứ bạn cần", "Tìm sản phẩm, món ăn, phòng và bất động sản từ người bán gần bạn."],
      "urmall-messages": ["Trò chuyện với người bán", "Hỏi người bán về sản phẩm và đơn hàng. Câu trả lời sẽ đến đây."],
      "urmall-notifications": ["Cập nhật đơn hàng", "Tiến độ đơn hàng, ưu đãi và thông báo quan trọng xuất hiện tại đây."],
      "urmall-cart": ["Giỏ hàng của bạn", "Món bạn thêm sẽ chờ ở đây cho đến khi bạn xem lại và đặt hàng."],
      "urmall-seller-notifications": ["Thông báo của doanh nghiệp", "Cập nhật gói, đánh giá và thông báo quan trọng của cửa hàng xuất hiện tại đây."],
      "urride-notifications": ["Thông báo nhà vận hành", "Yêu cầu chuyến đi mới, cập nhật chuyến và thông báo cho xe của bạn xuất hiện tại đây."],
      "urmall-photo-search": ["Tìm bằng ảnh", "Chụp hoặc chọn một ảnh, KAI sẽ tìm sản phẩm tương tự từ người bán gần bạn."],
      "area-add-location": ["Thêm địa điểm lên bản đồ", "Chạm + để thêm điểm đón, cửa hàng, trường học hoặc chợ. Địa điểm được xem xét trước khi người khác thấy."],
      "kai-assistant": [
        "Hãy gặp KAI, trợ lý của bạn",
        "Hãy hỏi KAI để tìm sản phẩm, chuyến đi hoặc trợ giúp về biểu mẫu. Kéo nó đi bất cứ đâu."
      ],
      "urride-auto-hours": ["Giờ của bạn, tự động", "Chạm mũi tên để chọn giờ trực tuyến và ngoại tuyến mỗi ngày. KunThai tự chuyển và báo cho bạn."],
      "visibility-credits": ["Tiếp cận nhiều người hơn", "Tín dụng hiển thị đưa bài viết, sản phẩm và dịch vụ của bạn đến nhiều người hơn. Chạm vào đây để kiếm, mua hoặc gửi tín dụng."],
      "app-slide": ["Vuốt để di chuyển", "Dùng một ngón tay vuốt sang trái hoặc phải để chuyển từ màn hình này sang màn hình khác."],
    }
  },

  de: {
    "ui": {
      "gotIt": "Verstanden",
      "hideAll": "Alle Tipps ausblenden",
      "close": "Tipp schließen",
      "tip": "Tipp"
    },
    "cards": {
      "explore-create": [
        "Teilen Sie Ihren ersten Beitrag",
        "Tippen Sie auf +, um Text, Fotos, Sprachnotizen oder Videos auf Explore zu posten."
      ],
      "urmall-register": [
        "Registrieren Sie Ihr Unternehmen kostenlos",
        "Eröffnen Sie Ihren UrMall-Shop, listen Sie auf, was Sie verkaufen, und erreichen Sie Käufer in Ihrer Nähe."
      ],
      "urride-register": [
        "Registrieren Sie Ihre Fahrt kostenlos",
        "Fügen Sie Ihr Fahrzeug oder Transportunternehmen hinzu und erhalten Sie Buchungen."
      ],
      "urmall-seller-add": [
        "Fügen Sie Ihren ersten Eintrag hinzu",
        "Produkte, Menüpunkte oder Eigenschaften, die Sie hier hinzufügen, werden Käufern angezeigt."
      ],
      "urmall-seller-orders": [
        "Hier treffen neue Bestellungen ein",
        "Überprüfen Sie jede Bestellung und aktualisieren Sie ihren Status, damit Käufer auf dem Laufenden bleiben."
      ],
      "urmall-seller-messages": [
        "Antwort an Käufer",
        "Hier landen Käuferfragen. Schnelle Antworten führen zu mehr Verkäufen."
      ],
      "urride-availability": [
        "Werden Sie aktiv, um Buchungen zu erhalten",
        "Passagiere können Sie nur finden und buchen, solange Sie aktiv sind."
      ],
      "area-sos": [
        "Notfallhilfe mit einem Fingertipp",
        "Tippen Sie auf SOS, um die Nummern von Polizei, Krankenwagen und Feuerwehr sowie Hilfe in der Nähe anzuzeigen."
      ],
      "area-live": ["Sieh den Verkehr voraus", "Die Live-Route zeigt freie, langsame und volle Straßen auf deinem Weg und findet eine schnellere. Du startest mit kostenloser Strecke."],
      "area-report": ["Sag anderen, was los ist", "Stau, Unfall oder gesperrte Straße: Ein Tipp zeigt es den Leuten in der Nähe."],
      "area-lock": [
        "Sperren Sie die Karte, während Sie sich bewegen",
        "Stoppt versehentliches Tippen und Beenden. Der Bildschirm bleibt eingeschaltet, bis Sie ihn entsperren."
      ],
      "area-focus": [
        "Konzentrieren Sie sich auf die Karte",
        "Blendet die Schaltflächen aus, sodass Sie mehr Karte sehen können. Der Bildschirm bleibt eingeschaltet."
      ],
      "urride-open-booking": ["Fahrt hier buchen", "Tippen Sie, um eine Fahrtanfrage zu senden. Betreiber in der Nähe sehen sie und können annehmen."],
      "urmall-search": ["Finden Sie, was Sie brauchen", "Suchen Sie Produkte, Mahlzeiten, Zimmer und Immobilien von Verkäufern in Ihrer Nähe."],
      "urmall-messages": ["Mit Verkäufern chatten", "Fragen Sie Verkäufer zu Produkten und Bestellungen. Antworten kommen hier an."],
      "urmall-notifications": ["Ihre Bestell-Updates", "Bestellfortschritt, Angebote und wichtige Hinweise erscheinen hier."],
      "urmall-cart": ["Ihr Warenkorb", "Hinzugefügte Artikel warten hier, bis Sie prüfen und bestellen."],
      "urmall-seller-notifications": ["Benachrichtigungen deines Geschäfts", "Tarif-Updates, Bewertungen und wichtige Hinweise für deinen Shop erscheinen hier."],
      "urride-notifications": ["Deine Betreiber-Benachrichtigungen", "Neue Fahrtanfragen, Fahrt-Updates und Hinweise zu deinem Fahrzeug erscheinen hier."],
      "urmall-photo-search": ["Mit einem Foto suchen", "Nehmen oder wählen Sie ein Foto, und KAI findet passende Produkte von Verkäufern in Ihrer Nähe."],
      "area-add-location": ["Einen Ort zur Karte hinzufügen", "Tippen Sie auf +, um einen Abholpunkt, ein Geschäft, eine Schule oder einen Markt hinzuzufügen. Er wird geprüft, bevor andere ihn sehen."],
      "kai-assistant": [
        "Lernen Sie KAI kennen, Ihren Assistenten",
        "Bitten Sie KAI um die Suche nach Produkten, Fahrten oder Hilfe bei einem Formular. Ziehen Sie es an eine beliebige Stelle."
      ],
      "urride-auto-hours": ["Ihre Zeiten, ganz automatisch", "Tippen Sie auf den Pfeil und wählen Sie, wann Sie jeden Tag online und offline gehen. KunThai schaltet für Sie um und sagt Ihnen Bescheid."],
      "visibility-credits": ["Erreichen Sie mehr Menschen", "Sichtbarkeits-Credits zeigen Ihre Beiträge, Produkte und Dienste mehr Menschen. Tippen Sie hier, um sie zu verdienen, zu kaufen oder zu senden."],
      "app-slide": ["Wischen, um zu wechseln", "Wischen Sie mit einem Finger nach links oder rechts, um von einem Bildschirm zum nächsten zu kommen."],
    }
  },
};
