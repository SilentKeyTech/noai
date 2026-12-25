/**
 * More names, in Arabic and Latin letters: Saudi and Gulf first and family names, names
 * from the wider Arab world, and names of people from elsewhere as they are
 * written in Arabic. Written for NOAI from general knowledge. Pure data, kept
 * raw; names.ts normalises it.
 */

/** First names that count on their own. */
export const MORE_GIVEN = `
نهى سهام مهند ابوعبيده سلاف نقولا مروان خديجه زينب عبدالرحيم عبدالرازق عبدالرزاق مضوي تامر حمدي وائل سمير هيفاء تشانديكا فاروق رفيق
عبدالمحمود الزبير هنادي رحاب عصام نوفل حكيمه سناء يونس امينه عبدالمنان عبدالغفار عبدالجبار عبدالستار عبدالحكيم عبدالحليم عبدالسلام عبدالظاهر عبدالعاطي عبدالغني عبدالفتاح عبدالقهار عبدالمؤمن عبدالمجيب عبدالنبي عبدالنور عبدالهادي
نسرين نهله نهاد هيثم ايهاب اكرم اشرف ايمن ايناس رانيا رشا ريهام زينات سعاد سميره سوزي طه علا غاده لميس لينا
منيره مهند ميساء ميسون نانسي نجيب هاني هشام وجدي يسرا يسريه مهاب معاذ لؤي لمياء قتيبه فؤاد فاديه غيداء عمار عاصم طلال صهيب سيرين سوسن زيد رويده
اشراقه تماضر محجوب بكري ميرغني معتصم حامدين مزمل مدثر نجلاء نفيسه عوضيه بثينه صلاحالدين حسبالرسول عبدالباسط عبدالجليل
عبدالمولى حسناء ادريس عبدالاله عبدالصمد فوزيه مليكه رشيده نعيمه فاطمهالزهراء الياس سفيان لطفي حاتم يسين ياسين عزوز مصطفاي شكيب
غيثه عبدالواحد عبدالحفيظ عبدالوهاب شوقي زكيه مولاي جمالالدين نزيهه وهيبه لمين بدرالدين نورالدين خيرالدين عزالدين صلاحالدين علاءالدين
كيرلس ابانوب بيشوي شنوده ميخائيل بولس بطرس مرقس لوقا متياس فيلوباتير بافلي مكاريوس تادرس شيماء دعاء رضوى سهير نجوى ميرفت شريهان
رامي ايلي طوني جوزيف جورج شربل مارون نقولا الياس كارلا ريتا ماريا نادين رنا لارا باسكال ميرنا كارول غسان باسل فراس مازن وائل كنان قصي
شعيل ردن قبلان عواض محمدو روشيل سيوبان عبدالكلام جاسر جازي جهيمان حباب حثلين حمده حميدان حويل خزام خزيم خلفان خليوي دايس دخيلالله دعيج ربيعان رزيق رشدان رميح رميزان زويد سبهان
سراج سليمى سمحان سويلم شتيوي شليل شماخ صنهات ضحيان ضيفالله طامي طحنون طليحان عبدان عبدالحق عبدالحي عبدالعليم عبدالكافي عبدالمتعال عبدالمقصود عبدالنور عبداللاه عبيدالله عطاالله
عطيهالله عليان غزاي غنيم فالحه فجحان فرجالله فهده فهيد قنيفذ لافيه لمار ليلاس محماس مدالله مرزن مسيعد مضحي مضيان نجر نشمي نعيمان نواره نوضاء هايس هباس هديبان هذلول هميجان هيفا
وبران ودعان وسميه رهام جوري ريتاج ريتال ريناد ريماس لارين ميار وتين وصايف الهنوف الجازي الجازيه العهود الجوري الشيماء بسنت تاله تسنيم داليه رتاج رتيل رنيم سديم شيهانه عريب
نايا هتون برنارد ادغار الفريد اليسون اميليو انجليكا ايزابيلا ايمانويل باولو باربارا بنجامين جاكوب جيرالد روزماري روزالي سيلفيا شارون غابرييل غراهام غريغوري فابيو فرانشيسكو
عبدالرشيد عبدالسميع عبدالقيوم عبدالمتين محمدعلي شهيدالاسلام رفيقالاسلام نورالاسلام جهانغير شمسالدين نظامالدين معينالدين قمرالدين سيفالدين برهانالدين تاجالدين نورالدين صلاحالدين
مشبب موضى وضحي مناور ملفى مفلح مقرن مداوي ناهس ضحوي عساف عيضه غنام قعيد كليب لافي سحيم شالح شويمي صنيتان جبران جلوي برجس برغش بلقاسم تراحيب عبدالحكيم
عبدالعال عبدالقوي عبدالمعطي عبدالمطلب عبدالناصر عبدالمولى عبدالشكور عبدربه حصيصه حليمه دليلا رابعه ريمه سبيكه عبطاء عفاف غزيل غزوى فلوه لطفيه مضاوي مزون ميثاء
هياف هنوف بلقيس تغريد دعد زليخه سلافه عاتكه عبله لبيبه ليان مادلين مرام نرمين نيفين هويدا بوعلام التيجاني جرجس مينا انطون جرجي جورجينا عبدو مارون مرقس ميخائيل نقولا
الميلود عبدالكبير لخضر فرزانه جاويد افتاب شبير شميم شهباز شعيب سرفراز ماريسيل جومار روينا جنيفر ماريو انطونيو خوسيه ميغيل فرناندو ريكاردو رودريغو ادواردو ارنولد
تشيدي محمت احمت بوراك اوزليم سيركان تولغا كوروش داريوش بهرام بهزاد مهران مهرداد نازنين بروانه
ساميرا عرفان عمران فيضان ذيشان ارسلان حمزه سلمان جنيد نعمان عدنان رضوان مزمل تنزيل شعيب ذوالفقار غلام خورشيد ماري ماري اوليفيا
`;

/** First names that are never Arabic. The word after one is the family name, unless it is an everyday word. */
export const MORE_GIVEN_FOREIGN = `
ثيلاكا كوماري شاميندا روان نوان لاهيرو كاسون دينوش انوشا شاميلا تشامارا سانجيوا ابهيشيك اميتاب
موسومي شريا بريانكا ايشواريا اكشاي ارافيند فينوث براديب براكاش جاياراج ماثيوز بيبين ديباك هاريش ناجيندرا فيناياك سوميترا
رودريغو جوي مارك انجلو جيسون غريس كريستيل ارلين روزا ادوين ارمان رودل نويل فيليب ميلاني تشيريل جانيس روزيل مارلون اليكس ليو انا اليسا
روناليزا جينالين جوسلين ماريبيل ماريلو رينالدو رولاندو ارنيل دانيلو ايملدا لورنا جوانا جونيل ديفيد جيروم ستيفان جيفري تنوير نيمال تسفاي
راجيندرا سوريندرا ناريندرا غانيش فيشنو سانتوش براشانت سوبرامانيام فاسوديفان بينوي شيجو بيجو راجيش سوريش راميش ماهيش جانيش دينيش موكيش فينكاتيش فينود براكاش برافين براديب
سانديب سونيل انيل راجو راهول روهيت فيكاس فيكرام لاكشمي سونيتا انيتا كافيتا ديبيكا انجالي نيها بوجا شانتي ارجون كريشنا راجان جوبال غوبال شانكار سرينيفاس
رونالدو الكسندر ديمتري ايرينا سفيتلانا كارينا هيروشي نورهاليزا سومتشاي ابيبي تيغست تاديسي بيكيلي سلاماويت مامادو فاتوماتا اميناتا كوامي اوتينو وانجيكو وانجيرو نجوزي
جون جيمس روبرت مايكل وليام ويليام ريتشارد جوزيف توماس تشارلز كريستوفر دانيال ماثيو انتوني ستيفن بول اندرو جوشوا كينيث كيفن برايان جورج ادوارد تيموثي جيسون راين
جاكسون نيكولاس اريك جوناثان لاري جاستن سكوت براندون سامويل باتريك الكساندر جاك دينيس جيري تايلر هنري دوغلاس بيتر نواه ايثان كريستيان والتر كيث الن الان روجر لورانس شون
البرت فنسنت فيليب مارتن سيمون غاريث غراهام باتريشيا جينيفر ليندا اليزابيث سوزان جيسيكا كارين نانسي ليزا مارغريت ساندرا اشلي كيمبرلي ايميلي ميشيل اماندا ميليسا ديبورا
ستيفاني ريبيكا لورا كاثلين ايمي انجيلا انا ايما نيكول هيلين سامانثا كاثرين كريستين راشيل كارولين جانيت كاثي فيكتوريا صوفي صوفيا كلير لوسي شارلوت غريس غرايس
بيير جان لوك فرنسوا اوليفييه باسكال تيري ماكس هانز كلاوس فولفغانغ يورغن هاينز ماركو لوكا جيوفاني اليساندرو بابلو كارلوس لويس خورخي بيدرو جواو تياغو ايفان سيرغي نيكولاي
اليكسي بافل يوري اولغا ناتاليا تاتيانا سفين لارس اريك كارل يوهان ماغنوس بيورن هنريك تشن يانغ تشاو هوانغ تشو كينجي تاكاشي ساتوشي اكيرا ناوكي
اوليفر رايموند غلوريا شاكيب شكيب فيراث مارينا كريستين كلوديا باتريس دينا مانوج يان كوبينا ايمي هيلين تاكومي سيباستيان كارلو كومارا هانا فيبي يوكي ايزابيل براساد انوب كارمن سانجاي ماساكو هاروكي يوكو تومويو شينجي يوشيرو مايومي لينه لاورا كلارا ستيفن الينا يوليا داريا ماريانا كاميلا فالنتينا دييغو سباستيان ماتيو اندريه اندريا فرانشيسكو روبرتو ماسيمو
بريجيت مونيك ايف جاكلين دومينيك فيرونيك سيلفي كاترين مارسيل رينيه غيوم انطوان كلود ادريان فابيان هوغو ليون فيليكس اوتو فريدريك دييتر غونتر هيلغا انغريد سوفيا ايلينا ميخائيلا بيتروس يانيس كوستاس فلاديمير فيكتور بوريس ايغور اوليغ انطون
كواسي كوفي ياو اكوا ابينا اولو شيدي نغوزي ايميكا اوبينا جيتاو وانجيكو موانغي كامو كيبروتو اوتشيينغ ويلسون غودوين غيفت بليسينغ جوسفات اسفاو غيتاتشو هايلي تسيهاي ميسيريت
`;

/** First names that are also ordinary words, and count only beside another name. */
export const MORE_MAYBE = `
شاهد جهاد محبوب عالم تيم كريم توفيق صابر امتياز اعتماد انتصار ابتسام افراح احلام ازدهار اسراء اشواق اغاريد هاله هبه هدير وسام بهاء تهاني جيهان سحر شروق شريفه صباح عبير منال نبيله همام وجدان وحيد مؤمن كريمه شذى رغد الفاتح ازهري الطيب الصادق التوم النعمان اسيا وداد زهير المهدي حوريه امين انيس منصف سكينه لالا الهام جميله كمال رياض ماجده عزه اماني صفوت معن زاهر نضال عدي فاتن
نيل اسلام اكرامي ماري هنادي الامين جزا حشر درع ربعي رشود رفاع زعل شداد صلبي ضافي عاتق عسكر عشبه عقيله غازيه فارع فضيله محيا مطيع معتق معلا مفضي مليح منادي منصوره ناجيه ناشي ناصره نافع نصيب نفل وازن
وشاح الريم الزهراء حلا درر دلع ديم رفاه روابي زمزم سدره سما ضي غلا كنده لدن ليال منار مهره همس ميزان هزاز مقبل مسلط ضاوي عتيق غرم فراج ماطر حجاب بنيان شعاع
شماء معالي مي ندي وفاء بسمه حوريه ذكرى روضه رفيف عتاب فوز مجد مروى يسر منصف مجدي لبيب نبيه هيكل كاشف ظفر اعجاز ريحان منظور مقصود نواز فهيم عديل نصرت بابو بريا
بشاير ميلا كادي شيفا دليم مفرح صقر جريد كوثر بشاره ثروت عصمت كميل محيي ميلود زبير اختر الطاف رفاقت حنيف خوان كوفي يوكي حسن سعيد امل خير نور
`;

/** Family names without the article. They count only after a name, since some are also words. */
export const MORE_FAMILY_AFTER = `
ابكر كجو تور بركاش لشكر مزيان اوحمان حماده ازعور وهبي فواخرجي بنشرقي عاشور قنديل بدر اوسو تشاو نوفاك شيخ شيكدار ميردا
دقنه بله قرشاب عبيد الضو صديق حامد بشير قباني طباره دويري طوجي بقاعي قطيش اكرامي صدقي بحيري بصري فقي كاماو باركر دوبوا كوريان بهتو ميا مجيب بلقاضي بوحمدي بوجمعه تاعرابت حمو شيخه زيتون العيساوي
حمادي حمودي سعداوي سعيدي سليماني طاهري عمراني فيلالي قادري لحسن مصباحي منصوري مهداوي موساوي ناصري هلالي وهبي يعقوبي يوسفي بناني برقاوي تونسي جزائري مغربي زواوي شاوي رحماني رحموني زيتوني
تلمساني دباغ رايس سبتي سلاوي شريف طالبي عروي عزوزي علمي غزالي فهمي حسني لطفي رشدي شكري فكري نظمي نجاتي شوقي ذهني زكي عزمي حلمي رمزي صبري فوزي وجدي مكرم وهبه عكاشه دياب خليفه شعبان شلتوت عبده
كنفاني درويش طوقان زعيتر بكداش جابري جندلي دالاتي سباعي سكر شربجي عظم عابدين قدسي مارديني ميداني نوري هنيدي صوان عبود عون غصن كنعان كرم متري معوض نعيمه نصار يازجي بستاني تويني جميل رحباني زغبي سركيس شديد غانم فغالي
راو نايدو شيتي بهات تشوهان ياداف ميشرا تيواري باندي غوش سينها فيرما راثور راجبوت بانيرجي موخيرجي حسين اسلام شكدر ملا بهويان تالوكدار باجوا جاويد غوندال راجا كياني لودهي مغل قاضي خطك مسعود
بابكر كرار كوكو ضرار الدقير ابوقرون حمدوك مكاوي عجيب كباشي حميدتي شداد ارباب كنه تيراب دقش جبريل ساتي خوجلي شيخالدين كبر عرمان قرشي دينق ملوال مشار قرنق
زروالي امزيل بلحاج بوشارب بوطيب اوعمو بنكيران بنعبدالله بنسعيد بنجلون برادة لحلو لعلج لمراني زياش حكيمي بونو مزراوي شعيبي تازي فاسي وزاني علوي ادريسي صقلي حجي عياش
زيدان بلومي ماجر سليماني براهيمي بلايلي عطال حمداوي تبون بوتفليقه زروال قايد بوضياف بلعيد غنوشي سعيد مرزوقي شابي جبالي جمعه بلمهدي خليفي عياري تريكي مسلمي طرابلسي
افريدي نيازي سركار بتاشاريا تشودري شودري خان شيخ انصاري صديقي فاروقي هاشمي بخاري غيلاني مرزا مالك شودهري بيغم خاتون اختر سيكدر موندول هالدر بيسواس داس روي بوس دوت
جاياسينغ جاياواردينا راجاباكسا ويكراماسينغ بانداراناياكا فرناندو دي سوزا بيلاي نامبيار كوروب فارغيز توماس جوشي ديساي شاه ميهتا مالهوترا كابور خانا سيث اغاروال جوشوا
نجيم شحاده شحاته بشور شماس حايك خياط نجار حداد خطيب عيتاني كرامي ارسلان جبران شهاب بيطار قباني طرزي اتاسي قوتلي حلبي حمصي شامي قصاب عطار صباغ نحاس بيطار كيالي
شيكابالا بشاي جرجس عبدالشهيد اسطفانوس سويرس ساويرس غبور حجازي طنطاوي دسوقي بدري جوده شلبي عشماوي غنيم زغلول متولي عجمي شعراوي بنداري سيسي مرسي
اندرسون ميتشل روسي رييس كروز سانتوس باوتيستا غارسيا دوتيرتي ماركوس راموس مندوزا فيلانويفا ديلاروسا اكينو باكياو اوبراين ايفانوفا مولر شنايدر سميث براون ويلسون تايلور
عريشي عداوي طوهري مجرشي كريري خواجي حمزي حكمي زيلعي شعبي صهلولي طميحي عبدلي قيسي معافا مجممي ابوطالب ابوشال ابوراس ابوالعلا ابوزيد مدخلي فيفي عطيف صميلي قحل مباركي
نجمي جعفري شراحيلي هزازي غزواني دغريري عقيلي بادريق باعبدالله بامحرز بامطرف بانافع بابكر باشراحيل بايزيد بغلف خاشقجي فقيه كعكي كتبي اندرقيري ميمني خوتاني فطاني لنجاوي
مليباري هوساوي فلاته برناوي تكروني بوعزيزي خوري فرنجيه جنبلاط ميقاتي معلوف مخزومي نصرالله حبيشي حبيش صليبا طنوس فاخوري مقدسي نابلسي عريقات دحلان بنعلي بناني براده بنكيران
كومار شارما بيلاي سينغ باتيل ريدي ناير مينون ايير غوبتا بيريرا سيلفا قريشي بوتو شريفوف سانتوس فرنانديز لوبيز غونزاليس رودريغيز هيرنانديز مارتينيز مولر شميدت ايفانوف يلماز دمير
حسيني احمدي كريمي محمدي رضائي تانغ وانغ تشانغ تاناكا سوزوكي باوتيستا ثابا اسانتي بواتينغ ليندكفيست مكارثي كروز اوكافور لوفيفر عازار
`;

/** Family names with the article that do not end in ي, so their shape does not give them away. They count after another word. */
export const MORE_FAMILY = `
الدويش الصيخان السواط الشهيل السهيل المهيدب الرويتع الرويس البدر البراك البريك البليهد الجاسم الجبر الجبير الجديع الجهيمان الجويعد الحامد الحجيلان الحربش الحقيل الحمدان الحمود الحميدان
الحواس الخرعان الداود الدغيم الدهام الراشد الربيش الرشود الرميان الزومان الزيد السبهان السديس السعدون السعود السلمان السلوم السليم السنان السويلم الشبانات الشقير الشيحه الصقير
الصويان الضبعان الضبيب الضلعان الطاسان الطخيم العايد العبدان العتيق العرفج العشيوان العصفور العقل العلولا العلي العمرو العوده العياف الغنيم الغيث الفرحان الفريدان الفهاد الفيصل
القعود القويز الكليب اللهيب الماجد المحيسن المحيميد المديهيم المرزوق المزروع المشيقح المطلق المعيقل المقيرن الملحم المنصور النعيم النقيدان النمله النويصر الهزاع الهويش الهويشل
الوابل الوهيب اليحيا المهيزع المحمود الفضاله الجودر الجلاهمه الرشيد الجدعان الجلعود الجارالله العطيه البسام العليان الزامل الغانم العيسى العبدالعزيز العبدالكريم العبداللطيف
العبدالرحمن العبدالقادر الابراهيم الجاسر الجبرين الجربوع الحصين الدريس الدغيثر الربيعه الربيعان الرميح الرميزان السماعيل السنيد الشعلان الشلهوب الشويعر العبيد العثيمين العجلان
العساف العمران العواد العويس الغنام الفالح الفايز الفريح الفهيد اللحيدان المحمد المسعود المشعل المفلح المهنا الموسى النفيسه الهويمل اليحيى اليوسف
`;

/** First names in Latin letters from countries the world lists are thin on: the Gulf, South Asia, the Philippines, Japan, East Africa, Ireland, Iran. */
export const MORE_GIVEN_LATIN = `
aamir abdelfattah abdelghani abdelhadi abdelhak abdelhakim abdelhamid abdelmajid abdelmoneim abdelnasser abdelrahim abdelsalam abdelwahab abderrahim
abdirahman abdulbasit abdulfattah abdulhameed abdulilah abdulkader abdullateef abdulmoneim abdulmonem abdulnasser abdulrazak abdulsamad abdulwahid abeba abebe
abhishek achieng adaeze adeel adhiambo adjoa afaf aftab afzal ahlam ahoud ahsan ajay ajith akash akbar akhil akhtar akihiro akiko akinyi akira alaa alamgir
alasdair albandari aleksandr aleksei alemayehu alhanouf alireza aljawhara aljazi aljoharah almaha almaz alreem altaf amaka amanuel amarjit amgad aminah amjad
amma anatoly andrey andriy aneesh anjana ankit ankur anmar anoop anyango aoife aparna aqeel arash aravind archana areeb areej arezoo arief arnel arshad arvin
arvind asayel aseel asep asghar ashfaq ashish ashwaq ashwin asif aslam asrar assaf atheel atieno avraham awadh awwad aysel ayumi azadeh azhar azman azza azzam
azzedine babajide bachir badreddine badrul balaji baljit baraka barasa barjas barrak bartosz basmah bassel batool bechara behnam behrouz behzad bekele
belkacem berhane bhavna bijan biju bimala binu biruk bolanle bongani botros boualem boutros burcu caoimhe catriona chafik chaminda chandrika chebet cherono
chibuzo chidera chidi chika chinelo chinenye chinwe chioma chipo chukwudi chukwuemeka chukwuma ciaran cillian colm czeslaw daham daichi daisuke dakhil danah
dareen dariush dawit dedy deema deepa deepak deirdre delwar demeke detlef dhafer dharmendra dhiyab dhuha dietmar dilip dilshan dimitra dimitris dipak diyab
dmitry dmytro eamon ehsan eidah eitan ekaterina elaheh eleftheria elfriede emiko endang eoghan erlinda evgeny eyob fadhel faduma fadwa fahda faheem faihan
faiz faizal farai farhad farhan fariba farooq farraj farshad farzana farzaneh fawad fawzi fayez fazal feras fereshteh fergus fethi finbar folake fouzia funke
gareth gaurav gbenga gennady georgios getachew ghaida ghaith ghala ghaleb ghalib ghanim ghulam giannis girgis girma gokhan govind grainne gurpreet gwyneth
habibullah hadeel haidar haider haile hailu haiyan hakima hamidreza hanadi hannelore hanouf haroon harpreet haruka haruki haruto hatim hattan hayder hazem
heike heiko helal hemant hessah hideki hiroko hiroshi hiroyuki hitesh hiwot hodan holger hongmei hossain houman houria hudhaifa huthaifa iain ifeanyi ifrah
iftikhar ihab ijaz ikechukwu ilya imtiaz inas inayat iqbal irmgard ishtiaq iwona iyabo jabir jahangir jalal jaouad jaroslaw jaser jaspreet jasser javaid javed
jawahir jayesh jaylord jeric jeroen jhon jiahao jianguo jianhua jihan jobin jochen jomar jonel joury jovelyn juma juman jumanah jumoke junaid junichi junjie
junko jurgen kabir kamarul kamau kaori kaoru kapil karanja kariuki karrar kashif kasun kateryna kaveh kavita kawther kazuki kazuo kebede keiko kelechi kenichi
kenta ketan khairuddin khamis khaoula khawla khozama khulood khuloud khurram kidane kimani kipchoge kiprono kirill kittipong kiyoshi koichi konstantinos
kostas kourosh krishnan kuldeep kumaran kunal kunle kyoko kyriakos lafi lahcen lahiru lakhdar lamees lanre larbi lateefah lemlem leszek liaquat liezel ligaya
lindiwe loida lojain lokesh lotfi loulwa lujayn luzviminda lyudmila maame maciej madawi mahinda mahnaz mahsa majdi majida makena makoto makram mamta mamun
manish manpreet mansoor maqsood maricel mariko marites mariusz marivic marwah marzoug masahiro masako masood masoud mastour mayank mayumi mazin mazlan megumi
mehmood mehran mehrdad meiling mekdes mekonnen menachem mervat meseret meshaal meshari mhairi michiko midori mikhail miroslaw mishaal miyuki mizanur moataz
modhi mohamud mohannad mohit mohsin mojtaba moncef moneera monirul morag morcos morteza mosaad mosab mosaed moteb moutaz muadh muataz muayyad mubashir
mudassar mudhawi mudhi muidh mujahid mulugeta munawar munirah munther murali murugan musaad musab mushabbab mushtaq mutasem muteb muthoni mutlag mutua
muzammil mwangi mykola nabih nadeem nadeen naeem najat najeeb nandini naoki naoko narayanan naresh nasreen nasrin natalya nattapong naveed nawaz nazanin
nazmul nazri nazrul neema neeraj nenita nermin nesma niall niamh nikhil nikolay nikos nilesh niloofar nimal nimco nining nirmala nisha nithin njeri njoroge
nkechi nneka noman nomsa noof noraini norhayati noriko noureddine ntombi nurhaliza nuwan nyambura obaidah obinna ochieng odhiambo ogechi oisin okechukwu
okello okoth oksana olav olufemi olusegun omid omondi onyango onyeka orla osagie osamah osamu otieno pacita padraig palesa pallavi panagiotis pankaj paramjit
paresh parisa parvin pejman pemba perlita pervaiz petros piyush pouya prabhu pradeep pramod prasert praveen preecha preeti priyantha przemyslaw qais qusay
raafat rabab rachida radwan rafiqul ragheb raghu ragnar rajaa rajat rajeev rajesh rajkumar ramakrishna ramil raneem rashida rawabi razak redouane reena refaat
rehan rehema rehman reiner rekha renad renu reynaldo rhona rhys riaz rimas rinad ritaj rizky rizwan roaa rodel roisin rommel roshan rosli rosnah ruaa ruairi
rudo ruel rukhsana ruqayyah ruwan ryota sabreen sachiko sadaf sadeem saeeda safiyah saif sajeev sajid sajjad salahuddin salamah samer sampath sangeeta saoirse
sarfraz satoshi sattam saurabh savita seema seetah segun seham senait senthil sepideh serhii serkan shabana shabbir shafiq shahad shahbaz shaheen shahidul
shahram shahrul shahzad shaista shaji shakeel shakir shamim shamsul shanmugam sharmin shaukat shehzad shenouda shereen shibu shigeru shimon shinichi shinji
shlomo shoaib shobha shorouq shoug shouq shubham siamak siddharth siegfried simran sinead siobhan sirajul sita sivakumar siyabonga sizwe slimane sneha sohaib
sohail soheil somchai somsak sourav spyros sreejith srinivas stavros stelios subramanian suchart sudha sudhir sugeng suhail suhaila suhaimi suharto sujan
suliman sumit sundus sunil suparman supriyadi surasak surendra surjit suryani susilo sutrisno swati syafiq tabassum tadashi tadesse tadeusz taghreed tahereh
tahira takahiro takashi takeshi takumi taleen tamadur tanveer tanvir taoufik tapiwa tariku taslima tasneem tatenda tatsuya tayo tebogo tendai tenzing teresita
terje tesfaye tetsuya tewodros thabo thamir thandeka thandi thandiwe thangaraj tharindu tharwat theyab thorsten thuraya tigist tinashe tomoko toshio toufic
tsehay tshepo tufail tuncay tunde turkiah uche uchenna ulrike umair umesh unnikrishnan upendo urszula vandana varun vasilis vasily venkat venkatesh vikas
vikram vineeth vinod vishal vivek volodymyr vyacheslav wadih wafa wafaa wagdy waheed wajdan wajid waldemar waltraud wambui wangari wanjiku wanjiru waqar waqas
warsame waseem weiming wekesa wenbo wesam wichai wieslaw winfried witold wojciech xiaoming xiuying xolani xuemei yalda yaroslav yasuko yazan yazeed yehuda
yelena yemi yifan yitzhak yohannes yoko yonas yoshio yossi yuki yukiko yumiko yumna yury yuta yuto yuxuan zahia zahid zahida zainal zakia zamil zawadi
zbigniew zeeshan zelalem zhiqiang zhiwei ziaur zihan zohaib zubair zulfiqar zulkifli
`;

/** The same, for names that are also a word or a place, and count only beside another name. */
export const MORE_MAYBE_LATIN = `
aarti danish genet harish ingo koji naif puja ronnel rowel sayed shahid shaker sheikha sherif shiva uwe wolfram yuko zenaida lucia helena
`;
