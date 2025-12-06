import Phaser from 'phaser';

// World scale: 100 pixels = 1 meter
const PIXELS_PER_METER = 100;

// Physics constants
const GRAVITY_METERS_PER_SECOND_SQUARED = 9.81; // Earth's gravity: 9.81 m/s²
const TARGET_FPS = 60; // Target frames per second

// Convert gravity to pixels per second squared for Matter.js
// Matter.js uses fixed timestep internally, so we use pixels per second squared
// Formula: (gravity m/s²) * (pixels/meter)
// Result: (9.81 m/s²) * (100 px/m) = 981 px/s²
const GRAVITY_PIXELS_PER_SECOND_SQUARED = GRAVITY_METERS_PER_SECOND_SQUARED * PIXELS_PER_METER;

// Arm rotation limits (in degrees) so that arms двигаются ТОЛЬКО перед корпусом
// 0° — рука строго вниз. Отрицательные углы — вперёд/вверх перед лицом.
// Текущее нижнее положение (как на скрине) считаем МАКСИМАЛЬНЫМ снизу:
// дальше назад (в положительные углы) руку не заводим.
const SHOULDER_MIN_ANGLE = -110;  // максимально вперёд/вверх (перед лицом)
const SHOULDER_MAX_ANGLE = 0;     // нижняя поза; дальше назад нельзя
const ELBOW_MIN_ANGLE = 0;       // полностью выпрямлена, без перегиба назад
const ELBOW_MAX_ANGLE = 135;     // максимальный сгиб локтя

// Helper functions for scale conversion
function metersToPixels(meters: number): number {
    return meters * PIXELS_PER_METER;
}

function pixelsToMeters(pixels: number): number {
    return pixels / PIXELS_PER_METER;
}

class GameScene extends Phaser.Scene {
    private score: number = 0;
    private scoreText!: Phaser.GameObjects.Text;
    private ground!: Phaser.Physics.Matter.Image;
    private basketballs: Phaser.Physics.Matter.Sprite[] = [];
    private rimCenterX: number = 0;
    private rimCenterY: number = 0;
    private rimRadius: number = 14;
    private hasBallInHand: boolean = true;
    private ballScored: boolean = false; // Флаг для отслеживания попадания
    private ballResultDetermined: boolean = false; // Флаг для отслеживания того, что результат уже определен
    private totalBallsAvailable: number = 6; // 1 в руке + 5 на земле
    private ballsUsed: number = 0; // Количество использованных мячей
    private lastDeltaTime: number = 16.67; // Последний delta time в миллисекундах (по умолчанию 60 FPS)
    
    // Arm parts for rotation
    private leftShoulder!: Phaser.GameObjects.Container;
    private leftUpperArm!: Phaser.GameObjects.Rectangle;
    private leftElbow!: Phaser.GameObjects.Container;
    private leftForearm!: Phaser.GameObjects.Rectangle;
    private leftHand!: Phaser.GameObjects.Container;
    
    private rightShoulder!: Phaser.GameObjects.Container;
    private rightUpperArm!: Phaser.GameObjects.Rectangle;
    private rightElbow!: Phaser.GameObjects.Container;
    private rightForearm!: Phaser.GameObjects.Rectangle;
    private rightHand!: Phaser.GameObjects.Container;
    private catInHand!: Phaser.GameObjects.Container;
    private ballInHand!: Phaser.Physics.Matter.Sprite;
    
    // Leg parts with joints
    private leftHip!: Phaser.GameObjects.Container;
    private leftUpperLeg!: Phaser.GameObjects.Rectangle;
    private leftKnee!: Phaser.GameObjects.Container;
    private leftLowerLeg!: Phaser.GameObjects.Rectangle;
    
    private rightHip!: Phaser.GameObjects.Container;
    private rightUpperLeg!: Phaser.GameObjects.Rectangle;
    private rightKnee!: Phaser.GameObjects.Container;
    private rightLowerLeg!: Phaser.GameObjects.Rectangle;
    
    // Person state
    private personX: number = 150;
    private personBottomY: number = 0;
    private torsoContainer!: Phaser.GameObjects.Container;
    private headObject!: Phaser.GameObjects.Arc;
    private torsoObject!: Phaser.GameObjects.Rectangle;
    private isCrouching: boolean = false;
    private isJumping: boolean = false;
    private personHeight: number = 0;
    private groundY: number = 0;
    private containerBaseY: number = 0; // Base Y position of container when standing
    private personBody!: Phaser.Physics.Matter.Sprite; // Physics body for person
    private personMass: number = 75; // Person's mass in kilograms (75 kg)
    
    // Jump parameters
    private jumpHeight: number = metersToPixels(0.3); // 30 cm = 0.3 meters = 30 pixels

    constructor() {
        super({ key: 'GameScene' });
    }

    create() {
        const { width, height } = this.scale;

        // Create world bounds
        this.matter.world.setBounds(0, 0, width, height);

        // Create ground/floor platform at 20 pixels (0.2 meters) from bottom
        this.groundY = height - 20; // 0.2m from bottom
        const groundY = this.groundY;
        const groundHeight = 20; // 0.2m thick
        
        // Create ground texture
        const groundGraphics = this.add.graphics();
        groundGraphics.fillStyle(0x8B4513); // Brown color for ground
        groundGraphics.fillRect(0, 0, width, groundHeight);
        groundGraphics.generateTexture('ground', width, groundHeight);
        groundGraphics.destroy();

        // Create physics body for ground (static platform)
        this.ground = this.matter.add.image(width / 2, groundY + groundHeight / 2, 'ground', undefined, {
            isStatic: true
        });
        this.ground.setDisplaySize(width, groundHeight);

        // Create snow layer on top of ground with variable thickness (2-5 pixels = 0.02-0.05m)
        this.createSnowLayer(width, groundY, groundHeight);

        // Create schematic figure of a person
        this.createPerson(width, groundY);

        // Create basketball hoop with backboard on the right side,
        // at 20px from the right window border
        this.createBasketHoop(width, groundY);

        // Create 5 basketballs in front of the person
        this.createBasketballs(width, groundY);

        // Create basketball in person's hand
        this.createBallInHand();

        // Setup keyboard controls
        this.setupControls();

        // Score text
        this.scoreText = this.add.text(20, 20, 'Очки: 0', {
            fontSize: '24px',
            color: '#ffffff',
            stroke: '#000000',
            strokeThickness: 4
        });
    }

    /**
     * Создаёт баскетбольное кольцо со щитом справа,
     * на расстоянии 20 пикселей от правой границы окна.
     */
    private createBasketHoop(screenWidth: number, groundY: number) {
        // Размеры щита
        const backboardWidth = 80;
        const backboardHeight = 60;

        // Центр щита: так, чтобы от правого края окна до правого края щита было 20px
        const backboardCenterX = screenWidth - 20 - backboardWidth / 2;

        // Высота щита над землёй (достаточно высоко над персонажем)
        const backboardCenterY = groundY - 220;

        // Рисуем щит
        const backboard = this.add.rectangle(
            backboardCenterX,
            backboardCenterY,
            backboardWidth,
            backboardHeight,
            0xffffff
        );
        backboard.setStrokeStyle(4, 0xffa500); // оранжевая рамка
        // Тыльная сторона щита параллельна правой границе окна (щит стоит вертикально)

        // Размер и позиция кольца
        this.rimRadius = 14;
        this.rimCenterX = backboardCenterX - backboardWidth / 2 - this.rimRadius + 8; // выступает из щита влево
        this.rimCenterY = backboardCenterY + 5;

        // Кольцо видно сбоку: эллипс (широкий по горизонтали = открытие видно, узкий по вертикали = толщина обода)
        const rimWidth = this.rimRadius * 2; // ширина эллипса (диаметр кольца)
        const rimThickness = 4; // толщина обода (высота эллипса)
        const rim = this.add.ellipse(
            this.rimCenterX,
            this.rimCenterY,
            rimWidth,
            rimThickness,
            0xffa500
        );
        rim.setStrokeStyle(3, 0xff6600);
        // Кольцо в профиль: тонкая вертикальная "дуга", открытая к персонажу слева
    }

    /**
     * Создаёт 5 баскетбольных мячей перед персонажем с реалистичной физикой.
     * Физические параметры баскетбольного мяча:
     * - Масса: 0.6 кг (600 грамм)
     * - Коэффициент восстановления (restitution): 0.8 (хороший отскок)
     * - Трение: 0.6 (умеренное трение)
     * - Радиус: 12 см (12 пикселей в масштабе 100px = 1m)
     */
    private createBasketballs(screenWidth: number, groundY: number) {
        const ballRadius = metersToPixels(0.12); // 12 см = 0.12 метра
        const ballMass = 0.6; // 0.6 кг
        const ballRestitution = 0.8; // коэффициент восстановления (отскок)
        const ballFriction = 0.6; // трение

        // Создаём текстуру баскетбольного мяча (оранжевый с черными линиями)
        const ballGraphics = this.add.graphics();
        ballGraphics.fillStyle(0xFF8C00); // оранжевый цвет мяча
        ballGraphics.fillCircle(ballRadius, ballRadius, ballRadius);
        
        // Черные линии на мяче (характерный рисунок баскетбольного мяча)
        ballGraphics.lineStyle(2, 0x000000);
        // Вертикальная линия
        ballGraphics.lineBetween(ballRadius, 0, ballRadius, ballRadius * 2);
        // Горизонтальная линия
        ballGraphics.lineBetween(0, ballRadius, ballRadius * 2, ballRadius);
        
        ballGraphics.generateTexture('basketball', ballRadius * 2, ballRadius * 2);
        ballGraphics.destroy();

        // Позиция персонажа (центр торса)
        const personCenterX = this.personX;
        const startX = personCenterX + 80; // перед персонажем
        const startY = groundY - ballRadius - 5; // на снегу

        // Создаём 5 мячей в ряд (статическими, чтобы они не падали)
        for (let i = 0; i < 5; i++) {
            const ballX = startX + i * (ballRadius * 2 + 10); // расстояние между мячами
            const ballY = startY;

            const ball = this.matter.add.sprite(ballX, ballY, 'basketball', undefined, {
                shape: {
                    type: 'circle',
                    radius: ballRadius
                },
                mass: ballMass,
                friction: ballFriction,
                restitution: ballRestitution,
                frictionAir: 0.01, // небольшое сопротивление воздуха
                isStatic: true // Статические, чтобы не падали и оставались на месте
            });

            ball.setDisplaySize(ballRadius * 2, ballRadius * 2);
            this.basketballs.push(ball);
        }
    }

    /**
     * Создаёт баскетбольный мяч в руке персонажа с теми же физическими параметрами.
     * Мяч статический и следует за рукой персонажа.
     */
    private createBallInHand() {
        const ballRadius = metersToPixels(0.12); // 12 см = 0.12 метра
        const ballMass = 0.6; // 0.6 кг
        const ballRestitution = 0.8; // коэффициент восстановления (отскок)
        const ballFriction = 0.6; // трение

        // Создаём мяч как статический физический объект
        // Начальная позиция будет обновляться в update()
        this.ballInHand = this.matter.add.sprite(0, 0, 'basketball', undefined, {
            shape: {
                type: 'circle',
                radius: ballRadius
            },
            mass: ballMass,
            friction: ballFriction,
            restitution: ballRestitution,
            frictionAir: 0.01,
            isStatic: true // Статический, чтобы не падал
        });

        this.ballInHand.setDisplaySize(ballRadius * 2, ballRadius * 2);
    }

    setupControls() {
        // Create keyboard input
        const leftKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT);
        const rightKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT);
        const downKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.DOWN);
        const upKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.UP);
        const spaceKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
        
        leftKey.on('down', () => {
            this.rotateArms(false); // Counter-clockwise
        });
        
        rightKey.on('down', () => {
            this.rotateArms(true); // Clockwise
        });
        
        downKey.on('down', () => {
            this.crouch();
        });
        
        upKey.on('down', () => {
            this.standUp();
        });
        
        spaceKey.on('down', () => {
            this.jump();
        });

        // Throw ball with T key
        const tKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.T);
        tKey.on('down', () => {
            this.throwBall();
        });
    }

    /**
     * Проверяет, попал ли брошенный мяч в корзину.
     * Если мяч прошел через кольцо (по X и Y координатам), засчитывает очко.
     */
    private checkBasketballScore() {
        if (!this.ballInHand || this.ballScored || this.ballResultDetermined) {
            return;
        }

        const ballX = this.ballInHand.x;
        const ballY = this.ballInHand.y;
        const ballVelocity = this.ballInHand.body?.velocity || { x: 0, y: 0 };

        // Проверяем, находится ли мяч в зоне кольца
        // Кольцо расположено горизонтально (эллипс), проверяем попадание по X и Y
        const rimLeft = this.rimCenterX - this.rimRadius;
        const rimRight = this.rimCenterX + this.rimRadius;
        const rimTop = this.rimCenterY - 4; // зона попадания (учитываем толщину обода)
        const rimBottom = this.rimCenterY + 4;

        // Мяч попал, если его центр прошел через кольцо
        // Проверяем, что мяч находится в горизонтальных пределах кольца
        // и прошел через вертикальную зону кольца (движется вниз)
        if (ballX >= rimLeft && ballX <= rimRight) {
            // Проверяем, что мяч прошел через кольцо (Y координата в пределах кольца)
            // и движется вниз (скорость Y положительная)
            if (ballY >= rimTop && ballY <= rimBottom && ballVelocity.y > 0) {
                // Засчитываем очко только один раз
                this.ballScored = true;
                this.ballResultDetermined = true;
                this.score++;
                this.scoreText.setText(`Очки: ${this.score}`);

                // Удаляем мяч после определения попадания
                this.time.delayedCall(500, () => {
                    this.removeThrownBall();
                    // Берем следующий мяч в руку
                    if (this.ballsUsed < this.totalBallsAvailable) {
                        this.pickUpNearestBall();
                    }
                });
                return;
            }
        }

        // Если мяч упал на землю или улетел далеко, удаляем его и берем следующий
        if (ballY > this.groundY + 50 || ballX < -100 || ballX > this.cameras.main.width + 100) {
            this.ballResultDetermined = true;
            this.time.delayedCall(500, () => {
                this.removeThrownBall();
                // Берем следующий мяч в руку
                if (this.ballsUsed < this.totalBallsAvailable) {
                    this.pickUpNearestBall();
                }
            });
        }
    }

    /**
     * Удаляет брошенный мяч с экрана после определения результата.
     */
    private removeThrownBall() {
        if (this.ballInHand && !this.hasBallInHand) {
            this.ballInHand.destroy();
            this.ballInHand = null as any; // Сбрасываем ссылку
        }
    }

    /**
     * Находит ближайший к персонажу мяч из лежащих на земле и перемещает его в руку.
     */
    private pickUpNearestBall() {
        // Проверяем, есть ли еще доступные мячи
        if (this.ballsUsed >= this.totalBallsAvailable) {
            return;
        }

        // Находим ближайший мяч к персонажу
        let nearestBall: Phaser.Physics.Matter.Sprite | null = null;
        let minDistance = Infinity;

        const personX = this.personX;
        const personY = this.containerBaseY;

        for (const ball of this.basketballs) {
            if (!ball || !ball.active) {
                continue;
            }

            const ballX = ball.x;
            const ballY = ball.y;
            const distance = Math.sqrt(
                Math.pow(ballX - personX, 2) + Math.pow(ballY - personY, 2)
            );

            if (distance < minDistance) {
                minDistance = distance;
                nearestBall = ball;
            }
        }

        // Если нашли ближайший мяч, перемещаем его в руку
        if (nearestBall) {
            // Удаляем мяч из массива
            const index = this.basketballs.indexOf(nearestBall);
            if (index > -1) {
                this.basketballs.splice(index, 1);
            }

            // Сохраняем параметры мяча
            const ballRadius = metersToPixels(0.12);
            const ballMass = 0.6;
            const ballRestitution = 0.8;
            const ballFriction = 0.6;

            // Удаляем старый мяч
            nearestBall.destroy();

            // Создаем новый статический мяч в руке
            this.ballInHand = this.matter.add.sprite(0, 0, 'basketball', undefined, {
                shape: {
                    type: 'circle',
                    radius: ballRadius
                },
                mass: ballMass,
                friction: ballFriction,
                restitution: ballRestitution,
                frictionAir: 0.01,
                isStatic: true
            });

            this.ballInHand.setDisplaySize(ballRadius * 2, ballRadius * 2);
            this.hasBallInHand = true;
            this.ballScored = false; // Сбрасываем флаг попадания
            this.ballResultDetermined = false; // Сбрасываем флаг определения результата
        }
    }

    /**
     * Бросает мяч из руки персонажа в баскетбольную корзину.
     * Рассчитывает траекторию с учетом физики (гравитация, начальная скорость).
     */
    private throwBall() {
        // Проверяем, есть ли мяч в руке и не превышено ли количество попыток
        if (!this.hasBallInHand || !this.ballInHand || !this.rightHand) {
            return;
        }

        // Проверяем, не превышено ли количество доступных мячей
        if (this.ballsUsed >= this.totalBallsAvailable) {
            return;
        }

        // Получаем текущую позицию руки
        const handBounds = this.rightHand.getBounds();
        const startX = handBounds.centerX;
        const startY = handBounds.centerY;

        // Целевая позиция - центр кольца
        const targetX = this.rimCenterX;
        const targetY = this.rimCenterY;

        // Расстояние до цели
        const dx = targetX - startX;
        const dy = targetY - startY;
        const horizontalDistance = Math.abs(dx);
        const verticalDistance = Math.abs(dy);

        // Гравитация Matter.js в пикселях за секунду в квадрате
        // Используем реальную гравитацию из конфигурации
        const g = GRAVITY_PIXELS_PER_SECOND_SQUARED;

        // Оптимальный угол броска для баскетбола (около 50-55 градусов)
        // Рассчитываем угол на основе расстояния до цели
        const optimalAngle = 52 * (Math.PI / 180); // 52 градуса в радианах

        // Рассчитываем начальную скорость для попадания в цель
        // Используем формулу баллистики с учетом вертикального смещения
        // v0^2 = g * (dx^2) / (2 * cos^2(angle) * (dy + dx * tan(angle)))
        const cosAngle = Math.cos(optimalAngle);
        const sinAngle = Math.sin(optimalAngle);
        const tanAngle = Math.tan(optimalAngle);

        // Упрощенная формула для расчета начальной скорости в пикселях за секунду
        // Учитываем, что dy отрицательный (цель выше стартовой точки)
        const adjustedDy = Math.abs(dy);
        let initialSpeedPixelsPerSecond = Math.sqrt(
            (g * horizontalDistance * horizontalDistance) / 
            (2 * cosAngle * cosAngle * (adjustedDy + horizontalDistance * tanAngle))
        );

        // Используем микротайм (delta time) для нормализации скорости
        // Нормализуем к 60 FPS (16.67 мс за кадр)
        const targetFPS = 60;
        const targetDeltaTime = 1000 / targetFPS; // 16.67 мс
        const deltaTimeNormalization = this.lastDeltaTime / targetDeltaTime;
        
        // Уменьшаем скорость и применяем нормализацию через микротайм
        // Коэффициент 0.4 для замедления скорости броска
        const speedMultiplier = 0.4;
        initialSpeedPixelsPerSecond = initialSpeedPixelsPerSecond * speedMultiplier * deltaTimeNormalization;

        // Компоненты скорости в пикселях за секунду
        // Matter.js ожидает скорость в пикселях за секунду
        const velocityX = initialSpeedPixelsPerSecond * cosAngle * (dx > 0 ? 1 : -1);
        const velocityY = -initialSpeedPixelsPerSecond * sinAngle; // отрицательное, т.к. Y растет вниз

        // Делаем мяч нестатическим - просто меняем его свойства
        if (this.ballInHand.body) {
            // Устанавливаем позицию и делаем нестатическим через пересоздание тела
            const ballRadius = metersToPixels(0.12);
            const ballMass = 0.6;
            const ballRestitution = 0.8;
            const ballFriction = 0.6;
            
            // Сохраняем текущую позицию
            const currentX = startX;
            const currentY = startY;
            
            // Удаляем старое тело
            this.ballInHand.destroy();
            
            // Создаем новый нестатический мяч
            this.ballInHand = this.matter.add.sprite(currentX, currentY, 'basketball', undefined, {
                shape: {
                    type: 'circle',
                    radius: ballRadius
                },
                mass: ballMass,
                friction: ballFriction,
                restitution: ballRestitution,
                frictionAir: 0.01,
                isStatic: false
            });
            
            this.ballInHand.setDisplaySize(ballRadius * 2, ballRadius * 2);
        }

        // Устанавливаем позицию и скорость
        this.ballInHand.setPosition(startX, startY);
        this.ballInHand.setVelocity(velocityX, velocityY);

        // Убираем флаг наличия мяча в руке и сбрасываем флаги
        this.hasBallInHand = false;
        this.ballScored = false;
        this.ballResultDetermined = false;
        this.ballsUsed++; // Увеличиваем счетчик использованных мячей

        // Добавляем мяч в список брошенных мячей для отслеживания попадания
        // Проверка попадания будет в update()
    }

    rotateArms(clockwise: boolean) {
        // Разворачиваем "ось X" рук на 180°: меняем направление приращения угла.
        // Теперь при том же нажатии клавиши руки вращаются в противоположную сторону.
        const rotationAmountDeg = clockwise ? -3 : 3; // Degrees per rotation (инвертировано)
        
        // Rotate left arm parts
        if (this.leftShoulder) {
            this.leftShoulder.angle = Phaser.Math.Clamp(
                this.leftShoulder.angle + rotationAmountDeg,
                SHOULDER_MIN_ANGLE,
                SHOULDER_MAX_ANGLE
            );
        }
        // Локоть: чем выше рука, тем сильнее сгиб (НО в другую сторону, до -45° в верхней точке)
        if (this.leftElbow && this.leftShoulder) {
            const t = Phaser.Math.Clamp(
                (SHOULDER_MAX_ANGLE - this.leftShoulder.angle) /
                (SHOULDER_MAX_ANGLE - SHOULDER_MIN_ANGLE),
                0,
                1
            );
            // от -15° (внизу) до -45° (вверху)
            this.leftElbow.angle = -15 - (45 - 15) * t;
        }
        if (this.leftHand) {
            this.leftHand.angle += rotationAmountDeg;
        }
        
        // Rotate right arm parts
        if (this.rightShoulder) {
            this.rightShoulder.angle = Phaser.Math.Clamp(
                this.rightShoulder.angle + rotationAmountDeg,
                SHOULDER_MIN_ANGLE,
                SHOULDER_MAX_ANGLE
            );
        }
        // Аналогично для правого локтя (от -15° до -45°)
        if (this.rightElbow && this.rightShoulder) {
            const t = Phaser.Math.Clamp(
                (SHOULDER_MAX_ANGLE - this.rightShoulder.angle) /
                (SHOULDER_MAX_ANGLE - SHOULDER_MIN_ANGLE),
                0,
                1
            );
            this.rightElbow.angle = -15 - (45 - 15) * t;
        }
        if (this.rightHand) {
            this.rightHand.angle += rotationAmountDeg;
        }
    }

    update(time: number, delta: number) {
        // Сохраняем микротайм (delta time) для использования при броске
        this.lastDeltaTime = delta;

        // Continuously rotate arms when keys are held
        const cursors = this.input.keyboard!.createCursorKeys();
        
        if (cursors.left!.isDown) {
            this.rotateArms(false); // Counter-clockwise (left)
        }
        
        if (cursors.right!.isDown) {
            this.rotateArms(true); // Clockwise (right)
        }

        // Update basketball position in hand to follow the right hand
        if (this.hasBallInHand && this.ballInHand && this.rightHand) {
            // Get world position of the right hand
            const handBounds = this.rightHand.getBounds();
            const worldX = handBounds.centerX;
            const worldY = handBounds.centerY;
            
            // Update ball position
            this.ballInHand.setPosition(worldX, worldY);
        }

        // Check if thrown ball scored
        if (!this.hasBallInHand && this.ballInHand) {
            this.checkBasketballScore();
        }
    }

    createSnowLayer(width: number, groundY: number, groundHeight: number) {
        // Snow layer with variable thickness (2-5 pixels = 0.02-0.05 meters)
        const maxSnowHeight = 5; // 0.05m max thickness
        const snowGraphics = this.add.graphics();
        snowGraphics.fillStyle(0xFFFFFF); // White color for snow
        
        // Create uneven snow surface by drawing small segments with varying heights
        const segmentWidth = 3; // Small segments for smoother variation
        
        for (let x = 0; x < width; x += segmentWidth) {
            const thickness = 2 + Math.random() * 3; // Random thickness from 2 to 5 pixels (0.02-0.05m)
            const actualWidth = Math.min(segmentWidth, width - x);
            
            // Draw rectangle from top (varying height) to bottom
            snowGraphics.fillRect(
                x,
                maxSnowHeight - thickness, // Top edge (varies)
                actualWidth,
                thickness // Height varies from 2 to 5
            );
        }
        
        // Generate texture for snow
        snowGraphics.generateTexture('snow', width, maxSnowHeight);
        snowGraphics.destroy();
        
        // Add snow visual on top of ground
        const snowSprite = this.add.image(0, groundY, 'snow');
        snowSprite.setOrigin(0, 0); // Top-left origin
        snowSprite.setDisplaySize(width, maxSnowHeight);
    }

    createPerson(width: number, groundY: number) {
        // Person parameters
        this.personHeight = metersToPixels(1.75); // 175 cm = 1.75 meters = 175 pixels
        // Центр контейнера так, чтобы от левой границы окна до левого края торса было 20px:
        // left = personX - torsoWidth / 2 => personX = 20 + torsoWidth / 2 = 20 + 15 = 35
        this.personX = 35; // Position from left edge
        this.personBottomY = groundY;
        
        // Proportions (approximate human proportions)
        const headRadius = 15; // Head radius
        const torsoWidth = 30;
        const torsoHeight = 70;
        const armWidth = 8;
        const upperArmLength = 35; // Upper arm length
        const forearmLength = 30; // Forearm length
        const legWidth = 12;
        const upperLegLength = 45; // Upper leg (thigh) length
        const lowerLegLength = 40; // Lower leg length
        
        // Calculate positions - сначала в локальной системе (верх головы = 0),
        // потом переведём их в систему координат контейнера, где (0,0) — центр.
        const totalLegLength = upperLegLength + lowerLegLength;
        
        const headY = headRadius;
        const headBottomY = headRadius * 2;
        const torsoTopY = headBottomY + 5;
        const torsoCenterY = torsoTopY + torsoHeight / 2;
        const shoulderY = torsoTopY + 15;
        const hipY = torsoTopY + torsoHeight;
        
        const totalHeight = hipY + totalLegLength;
        const centerOffset = totalHeight / 2;
        
        // Центр контейнера должен быть на высоте: groundY - centerOffset,
        // чтобы низ (ступни) оказался ровно на уровне снега.
        this.containerBaseY = groundY - centerOffset;
        this.torsoContainer = this.add.container(this.personX, this.containerBaseY);
        
        // Внутри контейнера (0,0) — его центр. Переводим все Y в "центр-relative":
        const localHeadY = headY - centerOffset;
        const localTorsoCenterY = torsoCenterY - centerOffset;
        const localShoulderY = shoulderY - centerOffset;
        const localHipY = hipY - centerOffset;
        
        // Head (circle)
        this.headObject = this.add.circle(0, localHeadY, headRadius, 0xFFDBAC);
        this.torsoContainer.add(this.headObject);
        
        // Torso (rectangle)
        this.torsoObject = this.add.rectangle(0, localTorsoCenterY, torsoWidth, torsoHeight, 0x4A90E2);
        this.torsoContainer.add(this.torsoObject);
        
        // Arms and legs, тоже в координатах центра контейнера
        this.createArmsWithJoints(0, localShoulderY, torsoWidth, armWidth, upperArmLength, forearmLength);
        this.createLegsWithJoints(localHipY, legWidth, upperLegLength, lowerLegLength);

        // РАНЬШЕ здесь добавлялся physics-body через Matter.
        // Он сильно путал позиционирование контейнера, поэтому для персонажа
        // оставляем только отрисовку и анимации — без физики.
    }

    // alignPersonFeetToGround больше не используется после упрощения позиционирования

    createArmsWithJoints(personX: number, shoulderY: number, torsoWidth: number, armWidth: number, upperArmLength: number, forearmLength: number) {
        const skinColor = 0xFFDBAC;
        
        // Left arm (relative to container, so personX is 0)
        // Крепим плечо по оси Y тела (X = 0), чтобы рука выходила из центра торса.
        const leftShoulderX = 0;
        
        // Left shoulder joint (container at shoulder position)
        this.leftShoulder = this.add.container(leftShoulderX, shoulderY);
        this.torsoContainer.add(this.leftShoulder);
        
        // Left upper arm — ВНИЗ, вдоль тела (вертикальный прямоугольник)
        this.leftUpperArm = this.add.rectangle(0, upperArmLength / 2, armWidth, upperArmLength, skinColor);
        this.leftShoulder.add(this.leftUpperArm);
        
        // Left elbow joint — внизу плеча
        this.leftElbow = this.add.container(0, upperArmLength);
        this.leftShoulder.add(this.leftElbow);
        
        // Left forearm — вниз, локоть слегка согнут НАЗАД (базовая поза в обратную сторону)
        this.leftForearm = this.add.rectangle(0, forearmLength / 2, armWidth, forearmLength, skinColor);
        this.leftElbow.add(this.leftForearm);
        // Базовый угол сгиба локтя назад
        this.leftElbow.angle = -15;
        
        // Left hand (container at end of forearm)
        this.leftHand = this.add.container(0, forearmLength);
        this.leftElbow.add(this.leftHand);
        const leftHandShape = this.add.rectangle(0, 0, 8, 8, skinColor);
        this.leftHand.add(leftHandShape);
        
        // Right arm тоже по оси Y тела (X = 0)
        const rightShoulderX = 0;
        
        // Right shoulder joint (container at shoulder position)
        this.rightShoulder = this.add.container(rightShoulderX, shoulderY);
        this.torsoContainer.add(this.rightShoulder);
        
        // Right upper arm — вниз вдоль тела
        this.rightUpperArm = this.add.rectangle(0, upperArmLength / 2, armWidth, upperArmLength, skinColor);
        this.rightShoulder.add(this.rightUpperArm);
        
        // Right elbow joint
        this.rightElbow = this.add.container(0, upperArmLength);
        this.rightShoulder.add(this.rightElbow);
        
        // Right forearm — вниз, локоть чуть согнут НАЗАД (базовая поза в обратную сторону)
        this.rightForearm = this.add.rectangle(0, forearmLength / 2, armWidth, forearmLength, skinColor);
        this.rightElbow.add(this.rightForearm);
        this.rightElbow.angle = -15;
        
        // Right hand (container at end of forearm) - holds cat
        this.rightHand = this.add.container(0, forearmLength);
        this.rightElbow.add(this.rightHand);

        // Чтобы персонаж был повернут ПРАВЫМ боком к камере,
        // левую руку делаем невидимой (как будто она "за корпусом"),
        // а правую — видимой и держащей кота.
        this.leftShoulder.setVisible(false);
        
        // Cat in right hand - скрыт
        this.catInHand = this.add.container(0, 0);
        this.rightHand.add(this.catInHand);
        this.catInHand.setVisible(false);
        
        const catRadius = 12;
        const catBody = this.add.circle(0, 0, catRadius, 0xFFA500); // Orange cat
        this.catInHand.add(catBody);
        
        // Cat eyes
        const eyeOffset = 4;
        const eyeSize = 2;
        const catEye1 = this.add.circle(-eyeOffset, -3, eyeSize, 0x000000);
        const catEye2 = this.add.circle(eyeOffset, -3, eyeSize, 0x000000);
        this.catInHand.add(catEye1);
        this.catInHand.add(catEye2);
        
        // Cat nose
        const catNose = this.add.triangle(0, 2, 0, 0, -3, 4, 3, 4, 0xFF69B4); // Pink nose
        this.catInHand.add(catNose);
    }

    createLegsWithJoints(hipY: number, legWidth: number, upperLegLength: number, lowerLegLength: number) {
        const pantsColor = 0x2C3E50;
        
        // Calculate position so legs end at ground level (relative to container)
        // Container is at personX, and we need legs to reach groundY
        // Since container's y is 0 when standing, and hipY is relative to container
        // we need to calculate so that hipY + upperLegLength + lowerLegLength = distance to ground
        
        // Left leg (скрытая "задняя" нога) — ставим по центру, как и правую
        const leftHipX = 0;
        
        // Left hip joint (container at hip position)
        this.leftHip = this.add.container(leftHipX, hipY);
        this.torsoContainer.add(this.leftHip);
        
        // Left upper leg (thigh) - pointing down
        this.leftUpperLeg = this.add.rectangle(0, upperLegLength / 2, legWidth, upperLegLength, pantsColor);
        this.leftHip.add(this.leftUpperLeg);
        
        // Left knee joint (container at knee position)
        this.leftKnee = this.add.container(0, upperLegLength);
        this.leftHip.add(this.leftKnee);
        
        // Left lower leg (shin) - pointing down to reach ground
        this.leftLowerLeg = this.add.rectangle(0, lowerLegLength / 2, legWidth, lowerLegLength, pantsColor);
        this.leftKnee.add(this.leftLowerLeg);
        
        // Right leg (видимая, "передняя") — строго под центром торса
        const rightHipX = 0;
        
        // Right hip joint (container at hip position)
        this.rightHip = this.add.container(rightHipX, hipY);
        this.torsoContainer.add(this.rightHip);
        
        // Right upper leg (thigh) - pointing down
        this.rightUpperLeg = this.add.rectangle(0, upperLegLength / 2, legWidth, upperLegLength, pantsColor);
        this.rightHip.add(this.rightUpperLeg);
        
        // Right knee joint (container at knee position)
        this.rightKnee = this.add.container(0, upperLegLength);
        this.rightHip.add(this.rightKnee);
        
        // Right lower leg (shin) - pointing down to reach ground
        this.rightLowerLeg = this.add.rectangle(0, lowerLegLength / 2, legWidth, lowerLegLength, pantsColor);
        this.rightKnee.add(this.rightLowerLeg);

        // Теперь "задней" делаем левую ногу, чтобы персонаж был правым боком.
        this.leftHip.setVisible(false);
    }

    crouch() {
        if (this.isJumping) return;
        
        this.isCrouching = true;
        const crouchAmount = 40; // Pixels to lower

        // Тазовые суставы (leftHip/rightHip) делаем жёсткими: никогда не вращаем их.
        // При приседании сгибаются только колени, бёдра остаются вертикальными.
        if (this.leftHip) this.leftHip.angle = 0;
        if (this.rightHip) this.rightHip.angle = 0;
        
        // Rotate knees to simulate crouching (56 degrees bend)
        this.leftKnee.angle = 56;
        this.rightKnee.angle = 56;
        
        // Lower torso container (move down)
        this.torsoContainer.y = this.containerBaseY + crouchAmount;
    }

    standUp() {
        if (this.isJumping) return;
        
        this.isCrouching = false;
        
        // Фиксируем тазовые суставы в нейтральном положении
        if (this.leftHip) this.leftHip.angle = 0;
        if (this.rightHip) this.rightHip.angle = 0;

        // Straighten knees
        this.leftKnee.angle = 0;
        this.rightKnee.angle = 0;
        
        // Return torso to normal position
        this.torsoContainer.y = this.containerBaseY;
    }

    jump() {
        if (this.isJumping) return;
        
        this.isJumping = true;

        // На прыжок тоже блокируем вращение тазовых суставов
        if (this.leftHip) this.leftHip.angle = 0;
        if (this.rightHip) this.rightHip.angle = 0;
        
        // If crouching, first stand up, then prepare and jump
        if (this.isCrouching) {
            // Stand up first
            this.tweens.add({
                targets: this.torsoContainer,
                y: this.containerBaseY,
                duration: 200,
                ease: 'Power2'
            });
            
            // Straighten knees during stand up
            this.tweens.add({
                targets: [this.leftKnee, this.rightKnee],
                angle: 0,
                duration: 200,
                onComplete: () => {
                    this.isCrouching = false;
                    
                    // Wait a bit, then slight crouch before jump
                    this.time.delayedCall(100, () => {
                        // Slight crouch for preparation
                        this.leftKnee.angle = 45;
                        this.rightKnee.angle = 45;
                        this.torsoContainer.y = this.containerBaseY + 10;
                        
                        // Jump after preparation
                        this.time.delayedCall(100, () => {
                            this.performJump();
                        });
                    });
                }
            });
        } else {
            // Jump directly with preparation
            this.performJump();
        }
    }

    performJump() {
        // Slight crouch before jump for preparation
        this.leftKnee.angle = 45;
        this.rightKnee.angle = 45;
        const prepareY = this.torsoContainer.y + 10;
        
        // Prepare (slight crouch)
        this.tweens.add({
            targets: this.torsoContainer,
            y: prepareY,
            duration: 100,
            ease: 'Power2',
            onComplete: () => {
                // Calculate jump target: 30 cm above snow level
                const jumpTargetY = this.containerBaseY - this.jumpHeight;
                
                // Jump up animation
                this.tweens.add({
                    targets: this.torsoContainer,
                    y: jumpTargetY,
                    duration: 300,
                    ease: 'Power2',
                    onComplete: () => {
                        // Fall down
                        this.tweens.add({
                            targets: this.torsoContainer,
                            y: this.containerBaseY,
                            duration: 300,
                            ease: 'Power2',
                            onComplete: () => {
                                this.isJumping = false;
                                this.isCrouching = false;
                                // Reset knee angles
                                this.leftKnee.angle = 0;
                                this.rightKnee.angle = 0;
                            }
                        });
                    }
                });
            }
        });
    }

}

const config: Phaser.Types.Core.GameConfig = {
    type: Phaser.AUTO,
    width: 800,  // 8 meters
    height: 600, // 6 meters
    parent: 'game-container',
    physics: {
        default: 'matter',
        matter: {
            gravity: { x: 0, y: GRAVITY_PIXELS_PER_SECOND_SQUARED }, // 9.81 m/s² = 981 px/s²
            // Matter.js использует фиксированный timestep внутренне, скорость должна быть в px/s
            debug: false
        }
    },
    audio: {
        disableWebAudio: true, // Отключаем Web Audio, чтобы избежать предупреждения про AudioContext
        noAudio: false
    },
    scene: GameScene
};

const game = new Phaser.Game(config);

